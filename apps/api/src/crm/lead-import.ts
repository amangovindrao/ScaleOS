import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, LeadCustomField, PipelineStage, Prisma } from '@scaleos/database';
import { ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { findMemberByEmail } from './crm-lookups';
import {
  LEAD_SOURCES,
  cleanTags,
  canSeeBudget,
  ensureDefaultPipelineStages,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
  recordActivity,
  recordAudit,
  withCrmTenant,
} from './crm-shared';
import { validateCustomFieldPayload } from './custom-fields.service';
import { findLeadDuplicates } from './duplicates';
import { parseCsv, parseXlsx } from './tabular';

export interface ImportInput {
  fileName: string;
  format?: 'csv' | 'xlsx';
  content?: string;
  contentBase64?: string;
  dryRun?: boolean;
  onDuplicate?: 'skip' | 'create';
  source?: string;
}

export interface ImportFieldError {
  field: string;
  message: string;
}

export interface ImportRowError {
  row: number;
  message: string;
  fieldErrors: ImportFieldError[];
}

export interface ImportDuplicateWarning {
  row: number;
  name: string;
  matchLeadIds: string[];
  reasons: string[];
  action: 'skipped' | 'created';
}

export interface ImportResult {
  dryRun: boolean;
  batchId: string | null;
  fileName: string;
  format: 'csv' | 'xlsx';
  status: 'completed' | 'completed_with_errors' | 'failed';
  totalRows: number;
  createdCount: number;
  skippedCount: number;
  errorCount: number;
  duplicateCount: number;
  errors: ImportRowError[];
  duplicates: ImportDuplicateWarning[];
  ignoredColumns: string[];
  createdLeadIds: string[];
}

const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const HEADER_ALIASES: Record<string, string> = {
  leadname: 'name',
  name: 'name',
  title: 'name',
  businessname: 'companyName',
  company: 'companyName',
  companyname: 'companyName',
  business: 'companyName',
  contact: 'contactPerson',
  contactname: 'contactPerson',
  contactperson: 'contactPerson',
  email: 'email',
  emailaddress: 'email',
  phone: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
  whatsapp: 'whatsapp',
  whatsappnumber: 'whatsapp',
  website: 'website',
  url: 'website',
  industry: 'industry',
  businesslocation: 'businessLocation',
  location: 'businessLocation',
  city: 'businessLocation',
  companysize: 'companySize',
  size: 'companySize',
  requiredservices: 'requiredServices',
  services: 'requiredServices',
  estimatedbudget: 'estimatedBudget',
  budget: 'estimatedBudget',
  budgetcurrency: 'budgetCurrency',
  currency: 'budgetCurrency',
  leadsource: 'source',
  source: 'source',
  sourcedetail: 'sourceDetail',
  priority: 'priority',
  leadstatus: 'stage',
  status: 'stage',
  stage: 'stage',
  notes: 'notes',
  note: 'notes',
  tags: 'tags',
  lastcontacteddate: 'lastContactedAt',
  lastcontacted: 'lastContactedAt',
  nextfollowupdate: 'nextFollowUpAt',
  nextfollowup: 'nextFollowUpAt',
  owneremail: 'ownerEmail',
  leadowner: 'ownerEmail',
  assignedtoemail: 'assignedEmail',
  assignedto: 'assignedEmail',
  assignedemployee: 'assignedEmail',
  department: 'departmentName',
  linkedin: 'social.linkedin',
  instagram: 'social.instagram',
  facebook: 'social.facebook',
  twitter: 'social.twitter',
  x: 'social.twitter',
  youtube: 'social.youtube',
};

function parseDateCell(value: string): Date | null | 'invalid' {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'invalid' : date;
}

function splitList(value: string): string[] {
  return value
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

@Injectable()
export class LeadImportService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async importLeads(auth: AuthContext, meta: RequestMeta | undefined, input: ImportInput): Promise<ImportResult> {
    const fileName = input.fileName.trim().slice(0, 255) || 'import';
    const looksLikeXlsx =
      input.format === 'xlsx' ||
      /\.xlsx$/i.test(fileName) ||
      (input.contentBase64?.replace(/^data:[^;]+;base64,/, '').slice(0, 4) === 'UEsD');
    const format: 'csv' | 'xlsx' = looksLikeXlsx ? 'xlsx' : 'csv';
    if (!input.content && !input.contentBase64) {
      throw new ValidationError('Import content is required', [
        { path: 'contentBase64', message: 'Provide CSV text or a base64 encoded file' },
      ]);
    }

    let sheet;
    try {
      if (format === 'xlsx') {
        const base64 = (input.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(base64 || input.content || '', 'base64');
        if (buffer.length === 0) throw new Error('Empty file');
        sheet = parseXlsx(buffer);
      } else {
        const text =
          input.content ??
          Buffer.from((input.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64').toString('utf8');
        sheet = parseCsv(text);
      }
    } catch (error) {
      throw new ValidationError('Import file could not be parsed', [
        { path: 'file', message: error instanceof Error ? error.message : 'Unsupported file' },
      ]);
    }

    if (sheet.headers.length === 0) {
      throw new ValidationError('Import file has no header row', [{ path: 'file', message: 'Missing headers' }]);
    }
    if (sheet.rows.length === 0) {
      throw new ValidationError('Import file has no data rows', [{ path: 'file', message: 'No rows to import' }]);
    }
    if (sheet.rows.length > 5000) {
      throw new ValidationError('Import is limited to 5000 rows per file', [
        { path: 'file', message: 'Too many rows' },
      ]);
    }
    if (input.source && !(LEAD_SOURCES as readonly string[]).includes(input.source)) {
      throw new ValidationError('Unknown lead source', [{ path: 'source', message: 'Unsupported source' }]);
    }

    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      await ensureDefaultPipelineStages(tx, organizationId);
      const stages = await tx.pipelineStage.findMany({ where: { organizationId, isActive: true } });
      const stageLookup = new Map<string, PipelineStage>();
      for (const stage of stages) {
        stageLookup.set(stage.key.toLowerCase(), stage);
        stageLookup.set(stage.name.toLowerCase(), stage);
      }
      const customDefs = await tx.leadCustomField.findMany({ where: { organizationId, isActive: true } });
      const customByHeader = new Map<string, LeadCustomField>();
      for (const definition of customDefs) {
        customByHeader.set(normalizeHeader(definition.key), definition);
        customByHeader.set(normalizeHeader(definition.label), definition);
        customByHeader.set(`custom${normalizeHeader(definition.key)}`, definition);
        customByHeader.set(`customfield${normalizeHeader(definition.key)}`, definition);
      }
      const departments = await tx.department.findMany({
        where: { organizationId, deletedAt: null },
        select: { id: true, name: true },
      });
      const departmentByName = new Map(departments.map((d) => [d.name.trim().toLowerCase(), d.id]));

      const columnMap: Array<{ header: string; target: string; customKey?: string }> = [];
      const ignoredColumns: string[] = [];
      for (const header of sheet.headers) {
        const normalized = normalizeHeader(header);
        if (!normalized) continue;
        const alias = HEADER_ALIASES[normalized];
        if (alias) {
          columnMap.push({ header, target: alias });
          continue;
        }
        const custom = customByHeader.get(normalized);
        if (custom) {
          columnMap.push({ header, target: 'customField', customKey: custom.key });
          continue;
        }
        ignoredColumns.push(header);
      }
      if (!columnMap.some((column) => column.target === 'name')) {
        throw new ValidationError('Import file must include a Lead Name column', [
          { path: 'file', message: 'Missing required column: Lead name' },
        ]);
      }

      const memberCache = new Map<string, { userId: string; name: string } | null>();
      const resolveMember = async (email: string) => {
        const key = email.toLowerCase();
        if (!memberCache.has(key)) {
          memberCache.set(key, await findMemberByEmail(tx, organizationId, email));
        }
        return memberCache.get(key) ?? null;
      };

      const budgetAllowed = canSeeBudget(auth);
      const onDuplicate = input.onDuplicate ?? 'skip';
      const dryRun = Boolean(input.dryRun);
      const errors: ImportRowError[] = [];
      const duplicates: ImportDuplicateWarning[] = [];
      const createdLeadIds: string[] = [];
      const validRows: Array<{ rowNumber: number; data: Prisma.LeadUncheckedCreateInput; duplicateMatch: ImportDuplicateWarning | null; duplicateIds: string[] }> = [];

      let batchId: string | null = null;
      if (!dryRun) {
        const batch = await tx.leadImportBatch.create({
          data: {
            organizationId,
            fileName,
            format,
            status: 'completed',
            totalRows: sheet.rows.length,
            importedBy: auth.user.id,
          },
        });
        batchId = batch.id;
      }

      for (let index = 0; index < sheet.rows.length; index += 1) {
        const raw = sheet.rows[index] ?? {};
        const rowNumber = index + 2; // 1-based including header row
        const fieldErrors: ImportFieldError[] = [];
        const values: Record<string, string> = {};
        const social: Record<string, string> = {};
        const customInput: Record<string, unknown> = {};
        for (const column of columnMap) {
          const cell = (raw[column.header] ?? '').trim();
          if (column.target === 'customField' && column.customKey) {
            if (cell !== '') customInput[column.customKey] = cell;
          } else if (column.target.startsWith('social.')) {
            if (cell !== '') social[column.target.slice('social.'.length)] = cell;
          } else {
            values[column.target] = cell;
          }
        }

        const name = values.name ?? '';
        if (!name) fieldErrors.push({ field: 'name', message: 'Lead name is required' });
        if (name.length > 200) fieldErrors.push({ field: 'name', message: 'Lead name must be at most 200 characters' });
        if (values.email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email) || values.email.length > 320)) {
          fieldErrors.push({ field: 'email', message: 'Email address is invalid' });
        }
        let stage: PipelineStage | undefined = stages[0];
        if (values.stage) {
          stage = stageLookup.get(values.stage.toLowerCase());
          if (!stage) fieldErrors.push({ field: 'stage', message: `Unknown pipeline stage "${values.stage}"` });
        }
        let priority: (typeof PRIORITIES)[number] = 'medium';
        if (values.priority) {
          const candidate = values.priority.toLowerCase();
          if (!(PRIORITIES as readonly string[]).includes(candidate)) {
            fieldErrors.push({ field: 'priority', message: 'Priority must be low, medium, high or urgent' });
          } else {
            priority = candidate as (typeof PRIORITIES)[number];
          }
        }
        let source = input.source ?? (format === 'xlsx' ? 'xlsx_import' : 'csv_import');
        if (values.source) {
          if (!(LEAD_SOURCES as readonly string[]).includes(values.source)) {
            fieldErrors.push({ field: 'source', message: `Unknown lead source "${values.source}"` });
          } else {
            source = values.source;
          }
        }
        let estimatedBudget: number | null = null;
        if (values.estimatedBudget) {
          const numeric = Number(values.estimatedBudget.replace(/[,\s]/g, ''));
          if (!Number.isFinite(numeric) || numeric < 0) {
            fieldErrors.push({ field: 'estimatedBudget', message: 'Estimated budget must be a non-negative number' });
          } else if (budgetAllowed) {
            estimatedBudget = numeric;
          }
        }
        let budgetCurrency: string | null = null;
        if (values.budgetCurrency) {
          const currency = values.budgetCurrency.toUpperCase();
          if (!/^[A-Z]{3}$/.test(currency)) {
            fieldErrors.push({ field: 'budgetCurrency', message: 'Currency must be a 3-letter code' });
          } else {
            budgetCurrency = currency;
          }
        }
        const lastContactedAt = parseDateCell(values.lastContactedAt ?? '');
        if (lastContactedAt === 'invalid') fieldErrors.push({ field: 'lastContactedAt', message: 'Last contacted date is invalid' });
        const nextFollowUpAt = parseDateCell(values.nextFollowUpAt ?? '');
        if (nextFollowUpAt === 'invalid') fieldErrors.push({ field: 'nextFollowUpAt', message: 'Next follow-up date is invalid' });

        let ownerUserId: string | null = null;
        if (values.ownerEmail) {
          const member = await resolveMember(values.ownerEmail);
          if (!member) fieldErrors.push({ field: 'ownerEmail', message: `Owner "${values.ownerEmail}" is not an active member` });
          else ownerUserId = member.userId;
        }
        let assignedToUserId: string | null = null;
        if (values.assignedEmail) {
          const member = await resolveMember(values.assignedEmail);
          if (!member) fieldErrors.push({ field: 'assignedEmail', message: `Assignee "${values.assignedEmail}" is not an active member` });
          else assignedToUserId = member.userId;
        }
        let departmentId: string | null = null;
        if (values.departmentName) {
          departmentId = departmentByName.get(values.departmentName.trim().toLowerCase()) ?? null;
          if (!departmentId) fieldErrors.push({ field: 'department', message: `Department "${values.departmentName}" was not found` });
        }

        const { values: customFields, issues: customIssues } = await validateCustomFieldPayload(
          tx,
          organizationId,
          customInput,
          { partial: false },
        );
        for (const issue of customIssues) {
          fieldErrors.push({ field: issue.path, message: issue.message });
        }

        if (fieldErrors.length > 0) {
          errors.push({
            row: rowNumber,
            message: `Row ${rowNumber} has ${fieldErrors.length} validation error(s)`,
            fieldErrors,
          });
          continue;
        }

        const email = values.email || null;
        const phone = values.phone || null;
        const whatsapp = values.whatsapp || null;
        const website = values.website || null;
        const companyName = values.companyName || null;
        let duplicateWarning: ImportDuplicateWarning | null = null;
        let duplicateIds: string[] = [];
        if (email || phone || whatsapp || website || companyName) {
          const matches = await findLeadDuplicates(tx, organizationId, {
            email,
            phone,
            whatsapp,
            website,
            companyName,
          });
          if (matches.length > 0) {
            duplicateIds = matches.map((match) => match.leadId);
            duplicateWarning = {
              row: rowNumber,
              name,
              matchLeadIds: duplicateIds,
              reasons: [...new Set(matches.flatMap((match) => match.reasons))],
              action: onDuplicate === 'skip' ? 'skipped' : 'created',
            };
            duplicates.push(duplicateWarning);
            if (onDuplicate === 'skip') {
              continue;
            }
          }
        }

        const now = new Date();
        const prospectingStage = 'discovered' as const;
        const data: Prisma.LeadUncheckedCreateInput = {
          organizationId,
          name,
          companyName,
          contactPerson: values.contactPerson || null,
          email,
          emailNormalized: normalizeEmail(email),
          phone,
          phoneNormalized: normalizePhone(phone),
          whatsapp,
          whatsappNormalized: normalizePhone(whatsapp),
          website,
          domain: normalizeDomain(website),
          industry: values.industry || null,
          businessLocation: values.businessLocation || null,
          companySize: values.companySize || null,
          socialProfiles: social,
          requiredServices: splitList(values.requiredServices ?? ''),
          estimatedBudget: budgetAllowed ? estimatedBudget : null,
          budgetCurrency: budgetAllowed ? budgetCurrency : null,
          source,
          sourceDetail: values.sourceDetail || null,
          discoveryNotes: null,
          discoveredBy: auth.user.id,
          ownerUserId,
          departmentId,
          assignedToUserId,
          priority,
          stageId: (stage ?? stages[0]!).id,
          prospectingStage,
          qualifiedAt: (stage?.key === 'qualified' || stage?.key === 'won') ? now : null,
          lastContactedAt: lastContactedAt instanceof Date ? lastContactedAt : null,
          nextFollowUpAt: nextFollowUpAt instanceof Date ? nextFollowUpAt : null,
          notes: values.notes || null,
          tags: cleanTags(splitList(values.tags ?? '')),
          customFields: customFields as Prisma.InputJsonValue,
          importBatchId: batchId,
          createdBy: auth.user.id,
        };
        validRows.push({ rowNumber, data, duplicateMatch: duplicateWarning, duplicateIds });
      }

      if (!dryRun) {
        for (const row of validRows) {
          const lead = await tx.lead.create({ data: row.data });
          createdLeadIds.push(lead.id);
          await recordActivity(tx, {
            organizationId,
            leadId: lead.id,
            type: 'lead_created',
            title: `Lead imported from ${fileName} (row ${row.rowNumber})`,
            actorUserId: auth.user.id,
            metadata: {
              importBatchId: batchId,
              fileName,
              row: row.rowNumber,
              duplicateLeadIds: row.duplicateIds,
            },
          });
          if (row.data.assignedToUserId) {
            await recordActivity(tx, {
              organizationId,
              leadId: lead.id,
              type: 'assignment_change',
              title: 'Lead assigned',
              actorUserId: auth.user.id,
              metadata: { assignedToUserId: row.data.assignedToUserId },
            });
          }
        }
      }

      const skippedCount = duplicates.filter((d) => d.action === 'skipped').length;
      const createdCount = dryRun
        ? validRows.filter((row) => !row.duplicateMatch || row.duplicateMatch.action === 'created').length
        : createdLeadIds.length;
      const status: ImportResult['status'] =
        errors.length > 0 || duplicates.length > 0 ? 'completed_with_errors' : 'completed';
      if (batchId) {
        await tx.leadImportBatch.update({
          where: { id: batchId },
          data: {
            status,
            totalRows: sheet.rows.length,
            createdCount,
            skippedCount,
            errorCount: errors.length,
            duplicateCount: duplicates.length,
            errors: errors as unknown as Prisma.InputJsonValue,
            duplicates: duplicates as unknown as Prisma.InputJsonValue,
          },
        });
        await recordAudit(this.audit, tx, auth, meta, {
          action: 'crm.lead.imported',
          resourceType: 'lead_import_batch',
          resourceId: batchId,
          afterState: { fileName, format, totalRows: sheet.rows.length, createdCount, skippedCount, errorCount: errors.length, duplicateCount: duplicates.length },
        });
      }
      return {
        dryRun,
        batchId,
        fileName,
        format,
        status,
        totalRows: sheet.rows.length,
        createdCount,
        skippedCount,
        errorCount: errors.length,
        duplicateCount: duplicates.length,
        errors,
        duplicates,
        ignoredColumns,
        createdLeadIds,
      };
    });
  }

  async listBatches(auth: AuthContext) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) =>
      tx.leadImportBatch.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    );
  }
}
