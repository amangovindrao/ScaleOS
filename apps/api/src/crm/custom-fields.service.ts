import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, LeadCustomField, TenantTransaction } from '@scaleos/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { recordAudit, withCrmTenant } from './crm-shared';

export type CustomFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'boolean'
  | 'select'
  | 'multi_select'
  | 'email'
  | 'phone'
  | 'url';

export interface CustomFieldInput {
  key?: string;
  label: string;
  fieldType: CustomFieldType;
  options?: string[];
  helpText?: string | null;
  isRequired?: boolean;
  sortOrder?: number;
  isActive?: boolean;
}

export interface FieldValidationIssue {
  path: string;
  message: string;
}

function slugifyKey(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 50) || 'field'
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function scalarText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
    ? String(value)
    : '';
}

export function validateCustomFieldValue(
  field: Pick<LeadCustomField, 'key' | 'label' | 'fieldType' | 'options'>,
  raw: unknown,
): { value: unknown; issue?: FieldValidationIssue } {
  const path = `customFields.${field.key}`;
  const invalid = (message: string) => ({ value: null, issue: { path, message } });

  if (raw === null || raw === undefined || raw === '') {
    return { value: null };
  }

  switch (field.fieldType) {
    case 'text':
    case 'textarea': {
      if (typeof raw !== 'string' && typeof raw !== 'number') {
        return invalid(`${field.label} must be text`);
      }
      const text = String(raw);
      const max = field.fieldType === 'text' ? 500 : 10000;
      if (text.length > max) return invalid(`${field.label} must be at most ${max} characters`);
      return { value: text };
    }
    case 'number': {
      const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN;
      if (!Number.isFinite(num)) return invalid(`${field.label} must be a number`);
      return { value: num };
    }
    case 'date': {
      const date = typeof raw === 'string' || typeof raw === 'number' ? new Date(raw) : new Date(Number.NaN);
      if (Number.isNaN(date.getTime())) return invalid(`${field.label} must be a valid date`);
      return { value: date.toISOString().slice(0, 10) };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { value: raw };
      if (typeof raw !== 'string' && typeof raw !== 'number') return invalid(`${field.label} must be true or false`);
      const text = String(raw).trim().toLowerCase();
      if (['true', '1', 'yes'].includes(text)) return { value: true };
      if (['false', '0', 'no'].includes(text)) return { value: false };
      return invalid(`${field.label} must be true or false`);
    }
    case 'select': {
      if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
        return invalid(`${field.label} must be one of: ${field.options.join(', ')}`);
      }
      const text = String(raw);
      if (field.options.length > 0 && !field.options.includes(text)) {
        return invalid(`${field.label} must be one of: ${field.options.join(', ')}`);
      }
      return { value: text };
    }
    case 'multi_select': {
      if (!Array.isArray(raw) && typeof raw === 'object') {
        return invalid(`${field.label} must be a list of options`);
      }
      const values = Array.isArray(raw) ? raw.map(scalarText) : [scalarText(raw)];
      const allowed = field.options;
      if (allowed.length > 0) {
        const bad = values.find((item) => !allowed.includes(item));
        if (bad !== undefined) return invalid(`${field.label} contains an invalid option: ${bad}`);
      }
      return { value: values };
    }
    case 'email': {
      const text = scalarText(raw).trim();
      if (!EMAIL_RE.test(text) || text.length > 320) return invalid(`${field.label} must be a valid email`);
      return { value: text.toLowerCase() };
    }
    case 'phone': {
      const text = scalarText(raw).trim();
      if (!/^[+0-9()\-.\s]{6,40}$/.test(text)) return invalid(`${field.label} must be a valid phone number`);
      return { value: text };
    }
    case 'url': {
      const text = scalarText(raw).trim();
      try {
        const url = new URL(text);
        if (!['http:', 'https:'].includes(url.protocol)) return invalid(`${field.label} must be an http(s) URL`);
        return { value: url.toString().slice(0, 500) };
      } catch {
        return invalid(`${field.label} must be a valid URL`);
      }
    }
    default:
      return invalid(`${field.label} has an unsupported field type`);
  }
}

@Injectable()
export class CustomFieldsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext, includeInactive = false) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) =>
      tx.leadCustomField.findMany({
        where: { organizationId, ...(includeInactive ? {} : { isActive: true }) },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    );
  }

  async create(auth: AuthContext, meta: RequestMeta | undefined, input: CustomFieldInput) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const baseKey = slugifyKey(input.key || input.label);
      let key = baseKey;
      for (let suffix = 2; ; suffix += 1) {
        const existing = await tx.leadCustomField.findUnique({
          where: { organizationId_key: { organizationId, key } },
          select: { id: true },
        });
        if (!existing) break;
        if (input.key) {
          throw new ConflictError(`A custom field with key "${key}" already exists`);
        }
        key = `${baseKey}_${suffix}`;
      }
      this.assertOptions(input);
      const field = await tx.leadCustomField.create({
        data: {
          organizationId,
          key,
          label: input.label.trim(),
          fieldType: input.fieldType,
          options: input.options?.map((option) => option.trim()).filter(Boolean) ?? [],
          helpText: input.helpText?.trim() || null,
          isRequired: Boolean(input.isRequired),
          sortOrder: input.sortOrder ?? 0,
          isActive: input.isActive ?? true,
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.custom_field.created',
        resourceType: 'lead_custom_field',
        resourceId: field.id,
        afterState: field,
      });
      return field;
    });
  }

  async update(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    fieldId: string,
    input: Partial<Omit<CustomFieldInput, 'key'>>,
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const field = await tx.leadCustomField.findFirst({ where: { id: fieldId, organizationId } });
      if (!field) throw new NotFoundError('Custom field not found');
      const nextType = input.fieldType ?? field.fieldType;
      const nextOptions = input.options ?? field.options;
      this.assertOptions({ fieldType: nextType, options: nextOptions });
      const updated = await tx.leadCustomField.update({
        where: { id: field.id },
        data: {
          label: input.label?.trim() ?? field.label,
          fieldType: nextType,
          options: nextOptions,
          helpText: input.helpText === undefined ? field.helpText : input.helpText?.trim() || null,
          isRequired: input.isRequired ?? field.isRequired,
          sortOrder: input.sortOrder ?? field.sortOrder,
          isActive: input.isActive ?? field.isActive,
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.custom_field.updated',
        resourceType: 'lead_custom_field',
        resourceId: field.id,
        beforeState: field,
        afterState: updated,
      });
      return updated;
    });
  }

  async deactivate(auth: AuthContext, meta: RequestMeta | undefined, fieldId: string) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const field = await tx.leadCustomField.findFirst({ where: { id: fieldId, organizationId } });
      if (!field) throw new NotFoundError('Custom field not found');
      const updated = await tx.leadCustomField.update({
        where: { id: field.id },
        data: { isActive: false },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.custom_field.deactivated',
        resourceType: 'lead_custom_field',
        resourceId: field.id,
        beforeState: field,
        afterState: updated,
      });
      return updated;
    });
  }

  private assertOptions(input: { fieldType: CustomFieldType; options?: string[] }): void {
    if (input.fieldType === 'select' || input.fieldType === 'multi_select') {
      const options = (input.options ?? []).map((option) => option.trim()).filter(Boolean);
      if (options.length === 0) {
        throw new ValidationError('Select fields require at least one option', [
          { path: 'options', message: 'At least one option is required' },
        ]);
      }
    }
  }
}

/**
 * Validates arbitrary custom-field input against the organization's active
 * definitions. Unknown keys are rejected; required fields are enforced on create.
 */
export async function validateCustomFieldPayload(
  tx: TenantTransaction,
  organizationId: string,
  input: unknown,
  options: { partial: boolean; existing?: Record<string, unknown> },
): Promise<{ values: Record<string, unknown>; issues: FieldValidationIssue[] }> {
  const definitions = await tx.leadCustomField.findMany({
    where: { organizationId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }],
  });
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
  const issues: FieldValidationIssue[] = [];

  if (input === undefined || input === null) {
    if (!options.partial) {
      for (const definition of definitions) {
        if (definition.isRequired) {
          issues.push({
            path: `customFields.${definition.key}`,
            message: `${definition.label} is required`,
          });
        }
      }
    }
    return { values: options.existing ?? {}, issues };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return {
      values: options.existing ?? {},
      issues: [{ path: 'customFields', message: 'customFields must be an object keyed by field key' }],
    };
  }
  const payload = input as Record<string, unknown>;
  const merged: Record<string, unknown> = options.partial ? { ...(options.existing ?? {}) } : {};

  for (const key of Object.keys(payload)) {
    if (!byKey.has(key)) {
      issues.push({ path: `customFields.${key}`, message: `Unknown custom field "${key}"` });
    }
  }
  for (const definition of definitions) {
    const provided = Object.prototype.hasOwnProperty.call(payload, definition.key);
    if (!provided && options.partial) {
      continue;
    }
    const raw = provided ? payload[definition.key] : undefined;
    if (raw === null || raw === undefined || raw === '') {
      delete merged[definition.key];
      if (definition.isRequired) {
        issues.push({
          path: `customFields.${definition.key}`,
          message: `${definition.label} is required`,
        });
      }
      continue;
    }
    const result = validateCustomFieldValue(definition, raw);
    if (result.issue) {
      issues.push(result.issue);
    } else {
      merged[definition.key] = result.value;
    }
  }
  return { values: merged, issues };
}
