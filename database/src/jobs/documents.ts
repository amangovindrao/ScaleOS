import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import type { TenantTransaction } from '../tenant';

/** One shape for every document a client can see. It is what gets hashed, signed and printed. */
export interface PrintableDocument {
  kind: 'proposal' | 'contract' | 'change_order' | 'invoice' | 'receipt_voucher';
  heading: string;
  number: string;
  version: number;
  title: string;
  date: string;
  from: string;
  to: string;
  currency: string;
  facts: Array<[string, string]>;
  sections: Array<{ heading: string; body: string }>;
  lines: Array<{
    description: string;
    quantity: string;
    unitPrice: string;
    tax: string;
    total: string;
  }>;
  totals: Array<[string, string]>;
}

export type LinkScope = 'proposal' | 'contract' | 'change_order' | 'invoice';

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function documentHash(doc: unknown): string {
  return sha256Hex(canonicalJson(doc));
}

export function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Two-decimal string from a stored decimal, without going through a float. */
export function fixed2(value: { toFixed(digits: number): string }): string {
  return value.toFixed(2);
}

const day = (date: Date) => date.toISOString().slice(0, 10);

export async function workspaceName(
  tx: TenantTransaction,
  organizationId: string,
): Promise<string> {
  const finance = await tx.financeSetting.findUnique({
    where: { id: organizationId },
    select: { legalName: true },
  });
  if (finance?.legalName) return finance.legalName;
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true },
  });
  return org.name;
}

export async function clientRecipient(
  tx: TenantTransaction,
  organizationId: string,
  clientId: string,
): Promise<{ name: string; email: string | null }> {
  const client = await tx.client.findFirst({
    where: { id: clientId, organizationId },
    select: {
      name: true,
      email: true,
      contacts: {
        where: { deletedAt: null, isActive: true, email: { not: null } },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: { email: true },
        take: 1,
      },
    },
  });
  return {
    name: client?.name ?? 'Client',
    email: client?.email ?? client?.contacts[0]?.email ?? null,
  };
}

interface TaxLine {
  sacCode?: string | null;
}

export async function buildInvoiceDocument(
  tx: TenantTransaction,
  organizationId: string,
  invoiceId: string,
): Promise<PrintableDocument> {
  const invoice = await tx.financeInvoice.findFirstOrThrow({
    where: { id: invoiceId, organizationId },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });
  const tax = await tx.invoiceTaxDetail.findFirst({ where: { organizationId, invoiceId } });
  const profile = await tx.taxProfile.findFirst({ where: { organizationId } });
  const snapshot = (tax?.snapshot ?? {}) as {
    supplierName?: string;
    clientName?: string;
    supplierAddress?: string | null;
  };
  const client = invoice.clientId
    ? await clientRecipient(tx, organizationId, invoice.clientId)
    : { name: 'Client' };
  const taxLines = (Array.isArray(tax?.lines) ? tax.lines : []) as TaxLine[];
  const gst = tax?.regime === 'gst';

  const facts: Array<[string, string]> = [['Due date', day(invoice.dueDate)]];
  const totals: Array<[string, string]> = [['Subtotal', fixed2(invoice.subtotal)]];
  if (fixed2(invoice.discountTotal) !== '0.00')
    totals.push(['Discount', fixed2(invoice.discountTotal)]);
  if (gst && tax) {
    if (tax.supplierGstin) facts.push(['Supplier GSTIN', tax.supplierGstin]);
    if (tax.clientGstin) facts.push(['Client GSTIN', tax.clientGstin]);
    if (tax.placeOfSupply) facts.push(['Place of supply', tax.placeOfSupply]);
    if (tax.lutNumber) facts.push(['LUT', tax.lutNumber]);
    if (tax.supplyType === 'intra_state') {
      totals.push(['CGST', fixed2(tax.cgst)], ['SGST', fixed2(tax.sgst)]);
    } else {
      totals.push(['IGST', fixed2(tax.igst)]);
    }
  } else if (fixed2(invoice.taxTotal) !== '0.00') {
    totals.push(['Tax', fixed2(invoice.taxTotal)]);
  }
  totals.push(['Total', fixed2(invoice.total)]);

  const sections: PrintableDocument['sections'] = [];
  if (snapshot.supplierAddress)
    sections.push({ heading: 'Supplier address', body: snapshot.supplierAddress });
  if (tax?.supplyType === 'export_lut') {
    sections.push({
      heading: 'Export',
      body: 'Supply meant for export under Letter of Undertaking without payment of integrated tax.',
    });
  }
  if (invoice.notes) sections.push({ heading: 'Notes', body: invoice.notes });
  if (invoice.terms) sections.push({ heading: 'Terms', body: invoice.terms });
  if (profile?.paymentInstructions) {
    sections.push({ heading: 'How to pay', body: profile.paymentInstructions });
  }
  return {
    kind: 'invoice',
    heading: gst ? 'Tax Invoice' : 'Invoice',
    number: invoice.invoiceNumber,
    version: invoice.revision,
    title: `Invoice ${invoice.invoiceNumber}`,
    date: day(invoice.issueDate),
    from: snapshot.supplierName ?? (await workspaceName(tx, organizationId)),
    to: snapshot.clientName ?? client.name,
    currency: invoice.currency,
    facts,
    sections,
    lines: invoice.items.map((item, index) => {
      const sac = taxLines[index]?.sacCode;
      return {
        description: sac ? `${item.description} (SAC ${sac})` : item.description,
        quantity: item.quantity.toString(),
        unitPrice: fixed2(item.unitPrice),
        tax: `${item.taxRatePercent.toString()}%`,
        total: fixed2(item.totalAmount),
      };
    }),
    totals,
  };
}

/**
 * Creates a client link. The token embeds the workspace id so the lookup runs inside that
 * workspace's RLS context; the whole token is hashed and only the hash is stored.
 */
export async function createClientLink(
  tx: TenantTransaction,
  input: {
    organizationId: string;
    scope: LinkScope;
    targetId: string;
    clientId: string;
    recipientEmail: string;
    document: PrintableDocument;
    expiresAt: Date;
    createdBy: string | null;
  },
) {
  const token = `${input.organizationId}.${randomBytes(32).toString('base64url')}`;
  const link = await tx.clientLink.create({
    data: {
      organizationId: input.organizationId,
      scope: input.scope,
      targetId: input.targetId,
      clientId: input.clientId,
      tokenHash: sha256Hex(token),
      recipientEmail: input.recipientEmail.toLowerCase(),
      snapshot: asJson(input.document),
      documentHash: documentHash(input.document),
      expiresAt: input.expiresAt,
      createdBy: input.createdBy,
    },
  });
  return { link, token };
}

export function parseClientLinkToken(token: string | undefined): string | null {
  const match =
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9_-]{43}$/.exec(
      token ?? '',
    );
  return match?.[1] ?? null;
}

/** The token travels in the fragment, which browsers never send to a server. */
export function clientLinkUrl(webUrl: string, token: string): string {
  return `${webUrl.replace(/\/$/, '')}/c#${token}`;
}
