import type { Prisma } from '@scaleos/database';
import type { TenantTransaction } from '@scaleos/database';
import { normalizeDomain, normalizeEmail, normalizePhone } from './crm-shared';

export interface DuplicateProbe {
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  website?: string | null;
  companyName?: string | null;
  emailNormalized?: string | null;
  phoneNormalized?: string | null;
  whatsappNormalized?: string | null;
  domain?: string | null;
}

export interface DuplicateMatch {
  leadId: string;
  name: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  stageId: string;
  archivedAt: string | null;
  reasons: string[];
}

function probeValues(probe: DuplicateProbe) {
  const email = probe.emailNormalized ?? normalizeEmail(probe.email);
  const phone = probe.phoneNormalized ?? normalizePhone(probe.phone);
  const whatsapp = probe.whatsappNormalized ?? normalizePhone(probe.whatsapp);
  const domain = probe.domain ?? normalizeDomain(probe.website);
  const company = probe.companyName?.trim() || null;
  return { email, phone, whatsapp, domain, company };
}

function duplicateWhere(probe: DuplicateProbe): Prisma.LeadWhereInput | null {
  const { email, phone, whatsapp, domain, company } = probeValues(probe);
  const or: Prisma.LeadWhereInput[] = [];
  if (email) or.push({ emailNormalized: email });
  if (phone) or.push({ phoneNormalized: phone });
  if (whatsapp) or.push({ whatsappNormalized: whatsapp });
  if (domain) or.push({ domain });
  if (company) or.push({ companyName: { equals: company, mode: 'insensitive' } });
  return or.length > 0 ? { OR: or } : null;
}

export async function findLeadDuplicates(
  tx: TenantTransaction,
  organizationId: string,
  probe: DuplicateProbe,
  excludeLeadId?: string,
): Promise<DuplicateMatch[]> {
  const where = duplicateWhere(probe);
  if (!where) {
    return [];
  }
  const values = probeValues(probe);
  const candidates = await tx.lead.findMany({
    where: {
      organizationId,
      deletedAt: null,
      ...(excludeLeadId ? { id: { not: excludeLeadId } } : {}),
      ...where,
    },
    select: {
      id: true,
      name: true,
      companyName: true,
      email: true,
      phone: true,
      stageId: true,
      archivedAt: true,
      emailNormalized: true,
      phoneNormalized: true,
      whatsappNormalized: true,
      domain: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });

  const matches: DuplicateMatch[] = [];
  for (const candidate of candidates) {
    const reasons: string[] = [];
    if (values.email && candidate.emailNormalized === values.email) {
      reasons.push('email');
    }
    if (
      values.phone &&
      (candidate.phoneNormalized === values.phone || candidate.whatsappNormalized === values.phone)
    ) {
      reasons.push('phone');
    }
    if (
      values.whatsapp &&
      (candidate.whatsappNormalized === values.whatsapp ||
        candidate.phoneNormalized === values.whatsapp)
    ) {
      reasons.push('whatsapp');
    }
    if (values.domain && candidate.domain === values.domain) {
      reasons.push('website');
    }
    if (
      values.company &&
      candidate.companyName &&
      candidate.companyName.trim().toLowerCase() === values.company.toLowerCase()
    ) {
      reasons.push('company_name');
    }
    if (reasons.length > 0) {
      matches.push({
        leadId: candidate.id,
        name: candidate.name,
        companyName: candidate.companyName,
        email: candidate.email,
        phone: candidate.phone,
        stageId: candidate.stageId,
        archivedAt: candidate.archivedAt ? candidate.archivedAt.toISOString() : null,
        reasons,
      });
    }
  }
  return matches;
}

export interface DuplicateGroup {
  key: string;
  matchOn: 'email' | 'phone' | 'website' | 'company_name';
  leads: Array<{
    id: string;
    name: string;
    companyName: string | null;
    email: string | null;
    phone: string | null;
    archivedAt: string | null;
    createdAt: string;
  }>;
}

export async function listDuplicateGroups(
  tx: TenantTransaction,
  organizationId: string,
): Promise<DuplicateGroup[]> {
  const leads = await tx.lead.findMany({
    where: { organizationId, deletedAt: null, mergedIntoId: null, archivedAt: null },
    select: {
      id: true,
      name: true,
      companyName: true,
      email: true,
      phone: true,
      emailNormalized: true,
      phoneNormalized: true,
      whatsappNormalized: true,
      domain: true,
      archivedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
    take: 5000,
  });

  const groups = new Map<string, DuplicateGroup>();
  const add = (
    matchOn: DuplicateGroup['matchOn'],
    value: string | null,
    lead: (typeof leads)[number],
  ) => {
    if (!value) return;
    const key = `${matchOn}:${value}`;
    const existing = groups.get(key);
    const entry = {
      id: lead.id,
      name: lead.name,
      companyName: lead.companyName,
      email: lead.email,
      phone: lead.phone,
      archivedAt: lead.archivedAt ? lead.archivedAt.toISOString() : null,
      createdAt: lead.createdAt.toISOString(),
    };
    if (existing) {
      if (!existing.leads.some((item) => item.id === lead.id)) {
        existing.leads.push(entry);
      }
    } else {
      groups.set(key, { key, matchOn, leads: [entry] });
    }
  };

  for (const lead of leads) {
    add('email', lead.emailNormalized, lead);
    add('phone', lead.phoneNormalized, lead);
    if (lead.whatsappNormalized && lead.whatsappNormalized !== lead.phoneNormalized) {
      add('phone', lead.whatsappNormalized, lead);
    }
    add('website', lead.domain, lead);
    add('company_name', lead.companyName?.trim().toLowerCase() || null, lead);
  }

  return [...groups.values()].filter((group) => group.leads.length > 1);
}
