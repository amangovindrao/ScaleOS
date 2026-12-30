/** Fixture records for the mocked Playwright suite. Dates stay relative to today. */

const iso = (days: number) => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.toISOString();
};
const day = (days: number) => iso(days).slice(0, 10);

export const CLIENTS = [
  {
    id: 'northwind',
    name: 'Northwind Traders',
    email: 'priya@northwind.example',
    phone: '9876543210',
    website: null,
    industry: 'Retail',
    status: 'active',
    notes: 'Prefers email.',
    address: 'Pune',
    contactName: 'Priya Shah',
    sourceLeadId: null,
    createdAt: iso(-80),
    archivedAt: null,
    gstin: null,
    stateCode: null,
    isExport: false,
  },
  {
    id: 'lumen',
    name: 'Lumen & Co',
    email: 'lee@lumen.example',
    phone: null,
    website: null,
    industry: 'Studio',
    status: 'active',
    notes: null,
    address: null,
    contactName: 'Lee Chen',
    sourceLeadId: null,
    createdAt: iso(-40),
    archivedAt: null,
    gstin: null,
    stateCode: null,
    isExport: false,
  },
  {
    id: 'monsoon',
    name: 'Monsoon Films',
    email: 'arjun@monsoon.example',
    phone: null,
    website: null,
    industry: 'Film',
    status: 'active',
    notes: null,
    address: null,
    contactName: 'Arjun Nair',
    sourceLeadId: null,
    createdAt: iso(-20),
    archivedAt: null,
    gstin: null,
    stateCode: null,
    isExport: false,
  },
  {
    id: 'atlas',
    name: 'Atlas Fitness',
    email: 'sam@atlas.example',
    phone: null,
    website: null,
    industry: 'Health',
    status: 'paused',
    notes: null,
    address: 'Pune',
    contactName: 'Sam Rao',
    sourceLeadId: null,
    createdAt: iso(-15),
    archivedAt: null,
    gstin: null,
    stateCode: null,
    isExport: false,
  },
  {
    id: 'cedar',
    name: 'Cedar Studio',
    email: 'nina@cedar.example',
    phone: null,
    website: null,
    industry: 'Design',
    status: 'onboarding',
    notes: null,
    address: null,
    contactName: 'Nina Das',
    sourceLeadId: null,
    createdAt: iso(-5),
    archivedAt: null,
    gstin: null,
    stateCode: null,
    isExport: false,
  },
  {
    id: 'harbour',
    name: 'Harbour Books',
    email: 'books@harbour.example',
    phone: null,
    website: null,
    industry: 'Publishing',
    status: 'completed',
    notes: null,
    address: null,
    contactName: 'Hari Sen',
    sourceLeadId: null,
    createdAt: iso(-120),
    archivedAt: null,
    gstin: null,
    stateCode: null,
    isExport: false,
  },
];

const client = (id: string) => {
  const row = CLIENTS.find((item) => item.id === id)!;
  return { id: row.id, name: row.name, email: row.email };
};

export const LEADS = [
  {
    id: 'lead-1',
    name: 'Casey Client',
    companyName: 'Fictional Co',
    email: 'casey@example.test',
    phone: null,
    industry: 'Software',
    notes: 'Asked for a website.',
    priority: 'high',
    prospectingStage: 'qualified',
    stage: { id: 'st-1', name: 'Qualified' },
    convertedClientId: null,
    convertedAt: null,
    createdAt: iso(-2),
  },
];

export const SERVICES = [
  {
    id: 'svc-1',
    name: 'Website',
    code: 'WEB',
    description: 'Five page site',
    sellingPrice: '10000.00',
    currency: 'INR',
    pricingModel: 'project',
    taxRate: '0',
    isActive: true,
  },
];

export const PROPOSALS = [
  {
    id: 'p-wait-1',
    number: 'QT-001',
    title: 'Website refresh',
    status: 'sent',
    clientId: 'northwind',
    client: client('northwind'),
    currency: 'INR',
    issueDate: iso(-3),
    expiryDate: iso(20),
    subtotal: '8000',
    discountTotal: '0',
    taxTotal: '0',
    total: '8000',
    sentAt: iso(-3),
    acceptedAt: null,
    currentVersion: 1,
    createdAt: iso(-4),
  },
  {
    id: 'p-wait-2',
    number: 'QT-002',
    title: 'Member app redesign',
    status: 'viewed',
    clientId: 'atlas',
    client: client('atlas'),
    currency: 'INR',
    issueDate: iso(-10),
    expiryDate: iso(10),
    subtotal: '4500',
    discountTotal: '0',
    taxTotal: '0',
    total: '4500',
    sentAt: iso(-9),
    acceptedAt: null,
    currentVersion: 1,
    createdAt: iso(-10),
  },
  {
    id: 'p-wait-3',
    number: 'QT-003',
    title: 'Brand kit',
    status: 'sent',
    clientId: 'cedar',
    client: client('cedar'),
    currency: 'INR',
    issueDate: iso(-1),
    expiryDate: iso(20),
    subtotal: '4000',
    discountTotal: '0',
    taxTotal: '0',
    total: '4000',
    sentAt: iso(-1),
    acceptedAt: null,
    currentVersion: 1,
    createdAt: iso(-1),
  },
  {
    id: 'p-wait-4',
    number: 'QT-004',
    title: 'Shop photos',
    status: 'sent',
    clientId: 'harbour',
    client: client('harbour'),
    currency: 'INR',
    issueDate: iso(-2),
    expiryDate: iso(20),
    subtotal: '2000',
    discountTotal: '0',
    taxTotal: '0',
    total: '2000',
    sentAt: iso(-2),
    acceptedAt: null,
    currentVersion: 1,
    createdAt: iso(-2),
  },
  {
    id: 'p-signed-1',
    number: 'QT-005',
    title: 'Film titles',
    status: 'accepted',
    clientId: 'monsoon',
    client: client('monsoon'),
    currency: 'INR',
    issueDate: iso(-12),
    expiryDate: iso(5),
    subtotal: '5000',
    discountTotal: '0',
    taxTotal: '0',
    total: '5000',
    sentAt: iso(-11),
    acceptedAt: iso(-6),
    currentVersion: 1,
    createdAt: iso(-12),
  },
  {
    id: 'p-signed-2',
    number: 'QT-006',
    title: 'Studio identity',
    status: 'accepted',
    clientId: 'lumen',
    client: client('lumen'),
    currency: 'INR',
    issueDate: iso(-18),
    expiryDate: iso(2),
    subtotal: '4000',
    discountTotal: '0',
    taxTotal: '0',
    total: '4000',
    sentAt: iso(-17),
    acceptedAt: iso(-8),
    currentVersion: 1,
    createdAt: iso(-18),
  },
  {
    id: 'p-signed-3',
    number: 'QT-007',
    title: 'Catalogue shoot',
    status: 'accepted',
    clientId: 'northwind',
    client: client('northwind'),
    currency: 'INR',
    issueDate: iso(-9),
    expiryDate: iso(8),
    subtotal: '3000',
    discountTotal: '0',
    taxTotal: '0',
    total: '3000',
    sentAt: iso(-8),
    acceptedAt: iso(-4),
    currentVersion: 1,
    createdAt: iso(-9),
  },
];

export function proposalDetail(id: string) {
  const row = PROPOSALS.find((item) => item.id === id);
  if (!row) return null;
  return {
    ...row,
    scope: 'Five pages',
    deliverables: 'A live site',
    exclusions: null,
    timeline: 'Four weeks',
    terms: 'Net 14',
    rejectedReason: null,
    items: [
      {
        id: `${id}-i1`,
        serviceId: 'svc-1',
        name: 'Website',
        description: null,
        quantity: '1',
        unitPrice: row.total,
        discountPercent: '0',
        taxRate: '0',
        netAmount: row.total,
        taxAmount: '0',
        totalAmount: row.total,
      },
    ],
    depositPercent: '0',
    contractBody: 'Test agreement text.',
    leadId: null,
    contractId: null,
    projectId: null,
    finalInvoiceId: null,
    deposit: null,
    versions: [{ version: 1, createdAt: row.createdAt, changeSummary: 'Created' }],
    signatures: [],
  };
}

export const CONTRACTS = [
  {
    id: 'k-1',
    number: 'CTR-001',
    title: 'Website agreement',
    status: 'active',
    clientId: 'northwind',
    client: client('northwind'),
    proposalId: 'p-signed-3',
    body: 'Keep the work confidential.',
    terms: null,
    value: '3000',
    currency: 'INR',
    startDate: iso(-4),
    endDate: null,
    signatoryName: 'Priya Shah',
    signatoryEmail: 'priya@northwind.example',
    signedAt: iso(-4),
    terminationReason: null,
    currentVersion: 1,
    createdAt: iso(-8),
  },
];

export function contractDetail(id: string) {
  const row = CONTRACTS.find((item) => item.id === id);
  if (!row) return null;
  return {
    ...row,
    versions: [{ version: 1, createdAt: row.createdAt, changeSummary: 'Signed' }],
    signatures: [],
  };
}

export const PROJECTS = [
  {
    id: 'proj-1',
    code: 'WEB-01',
    name: 'Northwind website',
    description: 'Build the site',
    clientId: 'northwind',
    status: 'active',
    priority: 'medium',
    startDate: iso(-4),
    targetEndDate: iso(20),
    budgetAmount: '3000',
    budgetCurrency: 'INR',
    scope: null,
    members: [{ userId: 'u-1', role: 'manager' }],
    progress: { percent: 50, completedTasks: 1, totalTasks: 2 },
    tasks: [
      {
        id: 'task-1',
        projectId: 'proj-1',
        title: 'Design',
        status: 'in_progress',
        priority: 'medium',
        assigneeUserId: 'u-1',
        ownerUserId: 'u-1',
        createdBy: 'u-1',
        dueDate: iso(5),
        blockedReason: null,
      },
      {
        id: 'task-2',
        projectId: 'proj-1',
        title: 'Build',
        status: 'todo',
        priority: 'medium',
        assigneeUserId: null,
        ownerUserId: 'u-1',
        createdBy: 'u-1',
        dueDate: null,
        blockedReason: null,
      },
    ],
  },
];

function invoice(
  id: string,
  number: string,
  clientId: string,
  total: string,
  status: string,
  due: number,
  paidAt: number | null = null,
) {
  const paid = status === 'paid' ? total : '0';
  return {
    id,
    invoiceNumber: number,
    status,
    clientId,
    projectId: null,
    proposalId: null,
    currency: 'INR',
    issueDate: iso(due - 14),
    dueDate: iso(due),
    subtotal: total,
    discountTotal: '0',
    taxTotal: '0',
    total,
    amountPaid: paid,
    amountCredited: '0',
    balanceDue: status === 'paid' ? '0' : total,
    notes: null,
    terms: null,
    issuedAt: iso(due - 14),
    paidAt: paidAt === null ? null : iso(paidAt),
    items: [
      {
        id: `${id}-i1`,
        description: 'Work',
        quantity: '1',
        unitPrice: total,
        discountPercent: '0',
        taxRatePercent: '0',
        netAmount: total,
        taxAmount: '0',
        totalAmount: total,
      },
    ],
  };
}

export const INVOICES = [
  invoice('inv-011', 'INV-011', 'monsoon', '2200', 'overdue', -12),
  invoice('inv-013', 'INV-013', 'lumen', '1800', 'issued', -3),
  invoice('inv-014', 'INV-014', 'northwind', '2400', 'issued', 4),
  invoice('inv-012', 'INV-012', 'atlas', '1600', 'issued', 9),
  invoice('inv-015', 'INV-015', 'cedar', '1400', 'issued', 14),
  invoice('inv-p1', 'INV-001', 'northwind', '900', 'paid', -20, -2),
  invoice('inv-p2', 'INV-002', 'lumen', '800', 'paid', -18, -4),
  invoice('inv-p3', 'INV-003', 'monsoon', '700', 'paid', -16, -6),
  invoice('inv-p4', 'INV-004', 'atlas', '1100', 'paid', -10, -8),
  invoice('inv-p5', 'INV-005', 'cedar', '600', 'paid', -9, -10),
  invoice('inv-p6', 'INV-006', 'harbour', '1200', 'paid', -7, -12),
  invoice('inv-p7', 'INV-007', 'northwind', '900', 'paid', -5, -1),
];

export function invoiceDetail(id: string) {
  const row = INVOICES.find((item) => item.id === id);
  if (!row) return null;
  return { ...row, payments: [], creditNotes: [], events: [], taxDetail: null, tds: [] };
}

export const TIME_ENTRIES = [
  {
    id: 'te-1',
    projectId: 'proj-1',
    taskId: 'task-1',
    userId: 'u-1',
    description: 'Homepage layout',
    workDate: iso(-1),
    startedAt: null,
    endedAt: iso(-1),
    durationMinutes: 90,
    billable: true,
    source: 'manual',
    status: 'draft',
    rejectionReason: null,
  },
];

export const LINKS = [
  {
    id: 'lnk-1',
    scope: 'proposal',
    targetId: 'p-wait-1',
    title: 'Website refresh',
    recipientEmail: 'priya@northwind.example',
    expiresAt: iso(10),
    createdAt: iso(-3),
    viewCount: 1,
    lastViewedAt: iso(-2),
    state: 'active',
  },
];

export const PUBLIC_VIEW = {
  scope: 'proposal',
  document: {
    kind: 'proposal',
    heading: 'Proposal',
    number: 'QT-001',
    version: 1,
    title: 'Website refresh',
    date: day(-3),
    from: 'Asha Kapoor Design',
    to: 'Northwind Traders',
    currency: 'INR',
    facts: [['Valid until', day(20)]],
    sections: [{ heading: 'Scope', body: 'Five pages' }],
    lines: [{ description: 'Website', quantity: '1', unitPrice: '8000', tax: '0%', total: '8000' }],
    totals: [
      ['Subtotal', '8000'],
      ['Total', '8000'],
    ],
  },
  documentHash: 'a'.repeat(64),
  expiresAt: iso(10),
  recipient: 'p***@northwind.example',
  state: 'open',
  signature: null,
  payment: null,
};

export const SETTINGS = {
  gstEnabled: false,
  gstin: null,
  legalName: 'Asha Kapoor Design',
  invoicePrefix: 'INV',
  baseCurrency: 'INR',
  supplierAddress: null,
  lutNumber: null,
  lutValidFrom: null,
  lutValidUntil: null,
  defaultGstRuleKey: null,
  remindersEnabled: true,
  reminderOffsets: [-3, 0, 7],
  paymentInstructions: 'Pay by UPI.',
};

export function itemsPage<T>(rows: T[], url: URL) {
  const search = (url.searchParams.get('search') ?? '').toLowerCase();
  const status = url.searchParams.get('status') ?? '';
  const filtered = rows.filter((row) => {
    const record = row as {
      name?: string;
      title?: string;
      invoiceNumber?: string;
      email?: string | null;
      status?: string;
    };
    const hay =
      `${record.name ?? ''} ${record.title ?? ''} ${record.invoiceNumber ?? ''} ${record.email ?? ''}`.toLowerCase();
    if (search && !hay.includes(search)) return false;
    if (status && record.status !== status) return false;
    return true;
  });
  return { items: filtered, total: filtered.length, page: 1, pageSize: 25 };
}

export function dataPage<T>(rows: T[], url: URL) {
  const page = itemsPage(rows, url);
  return { data: page.items, total: page.total, page: 1, pageSize: 25 };
}
