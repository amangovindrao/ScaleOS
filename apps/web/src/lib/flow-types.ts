/** Shapes returned by the lead-to-payment API. Decimals arrive as strings such as "250.5". */

export type Decimal = string;

export interface ItemsPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Projects, tasks and time use `data` instead of `items`. */
export interface DataPage<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface NamedRef {
  id: string;
  name: string;
  email?: string | null;
}

export const CLIENT_STATUSES = ['onboarding', 'active', 'inactive', 'paused', 'completed'] as const;

export interface Client {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  industry: string | null;
  status: string;
  notes: string | null;
  assignedToUserId?: string | null;
  nextFollowUpAt?: string | null;
  followUpNote?: string | null;
  address: string | null;
  contactName: string | null;
  sourceLeadId: string | null;
  createdAt: string;
  archivedAt: string | null;
  gstin: string | null;
  stateCode: string | null;
  isExport: boolean;
}

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

export interface Lead {
  id: string;
  name: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  whatsapp?: string | null;
  industry: string | null;
  source?: string | null;
  notes: string | null;
  priority: string;
  prospectingStage: string | null;
  assignedToUserId?: string | null;
  assignedToName?: string | null;
  nextFollowUpAt?: string | null;
  stage: { id: string; name: string } | null;
  convertedClientId: string | null;
  convertedAt: string | null;
  createdAt: string;
}

export const PRICING_MODELS = ['one_time', 'project', 'hourly', 'recurring'] as const;

export interface Service {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  sellingPrice: Decimal;
  internalCost?: Decimal | null;
  currency: string;
  pricingModel: string;
  taxRate: Decimal;
  isActive: boolean;
}

/* ------------------------------------------------------------------ links and signatures */

export type LinkScope = 'proposal' | 'contract' | 'change_order' | 'invoice';

export interface IssuedLink {
  id: string;
  url: string;
  recipientEmail: string;
  expiresAt: string;
  documentHash: string;
  emailQueued: boolean;
}

export interface ClientLink {
  id: string;
  scope: LinkScope;
  targetId: string;
  title: string;
  recipientEmail: string;
  expiresAt: string;
  createdAt: string;
  viewCount: number;
  lastViewedAt: string | null;
  state: 'active' | 'completed' | 'expired' | 'revoked';
}

export interface Signature {
  id: string;
  documentVersion: number;
  signerName: string;
  signerEmail: string;
  signedAt: string;
  ipAddress: string | null;
  documentHash: string;
  method: string;
}

export interface DocVersion {
  version: number;
  createdAt: string;
  changeSummary: string | null;
}

/* ------------------------------------------------------------------ proposals and contracts */

export const PROPOSAL_STATUSES = [
  'draft',
  'sent',
  'viewed',
  'accepted',
  'rejected',
  'expired',
  'withdrawn',
] as const;

export interface ProposalRow {
  id: string;
  number: string;
  title: string;
  status: string;
  clientId: string;
  client: NamedRef;
  currency: string;
  issueDate: string;
  expiryDate: string | null;
  subtotal: Decimal;
  discountTotal: Decimal;
  taxTotal: Decimal;
  total: Decimal;
  sentAt: string | null;
  acceptedAt: string | null;
  currentVersion: number;
  createdAt: string;
}

export interface ProposalItem {
  id: string;
  serviceId: string | null;
  name: string;
  description: string | null;
  quantity: Decimal;
  unitPrice: Decimal;
  discountPercent: Decimal;
  taxRate: Decimal;
  netAmount: Decimal;
  taxAmount: Decimal;
  totalAmount: Decimal;
}

export interface Deposit {
  id: string;
  amount: Decimal;
  currency: string;
  status: 'pending' | 'paid' | 'cancelled';
  paidAt: string | null;
  appliedInvoiceId: string | null;
  voucher?: { id: string; number: string; receivedOn: string; amount: Decimal } | null;
}

export interface Proposal extends ProposalRow {
  scope: string | null;
  deliverables: string | null;
  exclusions: string | null;
  timeline: string | null;
  terms: string | null;
  rejectedReason: string | null;
  items: ProposalItem[];
  depositPercent: Decimal;
  contractBody: string | null;
  leadId: string | null;
  contractId: string | null;
  projectId: string | null;
  finalInvoiceId: string | null;
  deposit: Deposit | null;
  versions: DocVersion[];
  signatures: Signature[];
}

export const CONTRACT_STATUSES = [
  'draft',
  'sent',
  'active',
  'expired',
  'terminated',
  'cancelled',
] as const;

export interface ContractRow {
  id: string;
  number: string;
  title: string;
  status: string;
  clientId: string;
  client: NamedRef;
  proposalId: string | null;
  body: string | null;
  terms: string | null;
  value: Decimal;
  currency: string;
  startDate: string | null;
  endDate: string | null;
  signatoryName: string | null;
  signatoryEmail: string | null;
  signedAt: string | null;
  terminationReason: string | null;
  currentVersion: number;
  createdAt: string;
}

export interface Contract extends ContractRow {
  versions: DocVersion[];
  signatures: Signature[];
}

/* ------------------------------------------------------------------ delivery */

export const PROJECT_STATUSES = [
  'planning',
  'not_started',
  'active',
  'on_hold',
  'at_risk',
  'completed',
  'cancelled',
] as const;

export interface Task {
  id: string;
  projectId: string | null;
  title: string;
  status: string;
  priority: string;
  assigneeUserId: string | null;
  ownerUserId: string | null;
  createdBy: string | null;
  dueDate: string | null;
  blockedReason: string | null;
}

export interface ProjectRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  clientId: string | null;
  status: string;
  priority: string;
  startDate: string | null;
  targetEndDate: string | null;
  budgetAmount: Decimal | null;
  budgetCurrency: string;
  scope: string | null;
  members: Array<{ userId: string; role: string }>;
  progress: { percent: number; completedTasks: number; totalTasks: number };
}

export interface Project extends ProjectRow {
  tasks: Task[];
}

export interface ChangeOrder {
  id: string;
  number: string;
  projectId: string;
  title: string;
  description: string;
  amount: Decimal;
  currency: string;
  timelineDays: number;
  status: string;
  decisionNote: string | null;
  invoiceId: string | null;
  createdAt: string;
}

export const TIME_STATUSES = ['draft', 'submitted', 'approved', 'rejected'] as const;

export interface TimeEntry {
  id: string;
  projectId: string;
  taskId: string | null;
  userId: string;
  description: string | null;
  workDate: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number;
  billable: boolean;
  source: string;
  status: string;
  rejectionReason: string | null;
}

export interface TimeSummary {
  totalMinutes: number;
  billableMinutes: number;
  approvedMinutes: number;
  pendingMinutes: number;
}

/* ------------------------------------------------------------------ billing */

export interface BillingSummary {
  currency: string;
  proposal: { id: string; number: string; total: Decimal; invoiced: boolean } | null;
  deposit: Deposit | null;
  changeOrders: ChangeOrder[];
  approvedMinutes: number;
  unapprovedMinutes: number;
}

export const INVOICE_STATUSES = [
  'draft',
  'pending_approval',
  'issued',
  'partially_paid',
  'paid',
  'overdue',
  'cancelled',
  'void',
] as const;

export interface InvoiceItem {
  id: string;
  description: string;
  quantity: Decimal;
  unitPrice: Decimal;
  discountPercent: Decimal;
  taxRatePercent: Decimal;
  netAmount: Decimal;
  taxAmount: Decimal;
  totalAmount: Decimal;
}

export interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  status: string;
  clientId: string | null;
  projectId: string | null;
  proposalId: string | null;
  currency: string;
  issueDate: string;
  dueDate: string;
  subtotal: Decimal;
  discountTotal: Decimal;
  taxTotal: Decimal;
  total: Decimal;
  amountPaid: Decimal;
  amountCredited: Decimal;
  balanceDue: Decimal;
  notes: string | null;
  terms: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  items: InvoiceItem[];
}

export interface Payment {
  id: string;
  receiptNumber: string;
  amount: Decimal;
  currency: string;
  method: string;
  referenceNumber: string | null;
  paymentDate: string;
  status: string;
}

export interface CreditNote {
  id: string;
  creditNoteNumber: string;
  status: string;
  total: Decimal;
  currency: string;
  reason: string;
  issueDate: string;
}

export interface TaxDetail {
  regime: 'gst' | 'non_gst';
  supplyType: string;
  supplierGstin: string | null;
  clientGstin: string | null;
  placeOfSupply: string | null;
  lutNumber: string | null;
  cgst: Decimal;
  sgst: Decimal;
  igst: Decimal;
  lines: Array<{ ruleKey: string; label: string; rate: Decimal; sacCode: string | null }>;
}

export interface Invoice extends InvoiceRow {
  payments: Payment[];
  creditNotes: CreditNote[];
  events: Array<{ id: string; eventType: string; createdAt: string }>;
  taxDetail: TaxDetail | null;
  tds: Array<{
    id: string;
    paymentId: string;
    sectionCode: string;
    ratePercent: Decimal;
    amount: Decimal;
  }>;
}

export interface Reminder {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  kind: string;
  status: string;
  sentAt: string | null;
  createdAt: string;
}

export interface BillingSettings {
  gstEnabled: boolean;
  gstin: string | null;
  legalName: string | null;
  invoicePrefix: string;
  baseCurrency: string;
  supplierAddress: string | null;
  lutNumber: string | null;
  lutValidFrom: string | null;
  lutValidUntil: string | null;
  defaultGstRuleKey: string | null;
  remindersEnabled: boolean;
  reminderOffsets: number[];
  paymentInstructions: string | null;
}

export interface TaxRule {
  id: string;
  kind: 'gst' | 'tds';
  ruleKey: string;
  label: string;
  sectionCode: string | null;
  sacCode: string | null;
  ratePercent: Decimal;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface Gateway {
  id: string;
  provider: string;
  displayName: string;
  mode: string;
  status: string;
  isEnabled: boolean;
  lastError: string | null;
}

/* ------------------------------------------------------------------ public client page */

export interface PublicDocument {
  kind: string;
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
    unitPrice: Decimal;
    tax: string;
    total: Decimal;
  }>;
  totals: Array<[string, Decimal]>;
}

export interface PublicLinkView {
  scope: LinkScope;
  document: PublicDocument;
  documentHash: string;
  expiresAt: string;
  recipient: string;
  state: 'open' | 'signed' | 'declined' | 'closed';
  signature: { signerName: string; signedAt: string; documentHash: string } | null;
  payment: {
    label: string;
    amount: Decimal;
    currency: string;
    paid: boolean;
    online: boolean;
    testMode: boolean;
    instructions: string | null;
  } | null;
}
