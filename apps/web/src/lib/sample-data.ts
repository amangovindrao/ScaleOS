/**
 * SAMPLE DATA. There is no clients, proposals or contracts API yet, so these screens use example
 * records. Every screen that shows them renders <SampleDataTag />. Dates are relative to `now`
 * so "overdue" stays overdue. Emails use the reserved .example domain.
 */

export type ClientStatus = 'active' | 'onboarding' | 'paused' | 'completed' | 'archived';
export type InvoiceStatus = 'draft' | 'due' | 'overdue' | 'paid';
export type ProposalStatus = 'sent' | 'signed';

export interface SampleContact {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
}

export interface SampleClient {
  id: string;
  name: string;
  status: ClientStatus;
  industry: string;
  city: string;
  since: string;
  contacts: SampleContact[];
  openProjects: number;
  notes?: string;
}

export interface SampleProposal {
  id: string;
  title: string;
  clientId: string;
  amount: number;
  status: ProposalStatus;
  sentOn: string;
  signedOn?: string;
}

export interface SampleInvoice {
  id: string;
  number: string;
  clientId: string;
  amount: number;
  status: InvoiceStatus;
  issuedOn: string;
  dueOn: string;
  paidOn?: string;
}

export interface SampleActivity {
  id: string;
  clientId: string;
  kind: 'email' | 'call' | 'invoice' | 'payment' | 'proposal' | 'note';
  text: string;
  at: string;
}

export interface SampleWorld {
  clients: SampleClient[];
  proposals: SampleProposal[];
  invoices: SampleInvoice[];
  activities: SampleActivity[];
  hoursThisWeek: number;
}

const DAY_MS = 86_400_000;

function dayOffset(now: Date, days: number): string {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0, 0);
  return new Date(base.getTime() + days * DAY_MS).toISOString();
}

export function emptyWorld(): SampleWorld {
  return { clients: [], proposals: [], invoices: [], activities: [], hoursThisWeek: 0 };
}

export function buildSampleWorld(now: Date): SampleWorld {
  const d = (days: number) => dayOffset(now, days);

  const clients: SampleClient[] = [
    {
      id: 'northwind',
      name: 'Northwind Traders',
      status: 'active',
      industry: 'Retail',
      city: 'Bengaluru',
      since: d(-420),
      openProjects: 2,
      notes: 'Prefers updates on Monday mornings. Pays by bank transfer.',
      contacts: [
        {
          id: 'northwind-1',
          name: 'Priya Shah',
          email: 'priya@northwind.example',
          phone: '+91 98450 10001',
          role: 'Marketing lead',
        },
        {
          id: 'northwind-2',
          name: 'Vikram Rao',
          email: 'accounts@northwind.example',
          role: 'Accounts',
        },
      ],
    },
    {
      id: 'lumen',
      name: 'Lumen & Co',
      status: 'active',
      industry: 'Architecture',
      city: 'Pune',
      since: d(-260),
      openProjects: 1,
      contacts: [
        {
          id: 'lumen-1',
          name: 'Dan Kumar',
          email: 'dan@lumen.example',
          phone: '+91 98220 20002',
          role: 'Partner',
        },
      ],
    },
    {
      id: 'bluebird',
      name: 'Bluebird Bakery',
      status: 'onboarding',
      industry: 'Food and drink',
      city: 'Mumbai',
      since: d(-12),
      openProjects: 1,
      notes: 'New client. Kick-off call booked for next week.',
      contacts: [
        { id: 'bluebird-1', name: 'Meera Iyer', email: 'meera@bluebird.example', role: 'Owner' },
      ],
    },
    {
      id: 'atlas',
      name: 'Atlas Fitness',
      status: 'active',
      industry: 'Health',
      city: 'Delhi',
      since: d(-190),
      openProjects: 1,
      contacts: [
        {
          id: 'atlas-1',
          name: 'Rohan Mehta',
          email: 'rohan@atlas.example',
          phone: '+91 98110 30003',
          role: 'Founder',
        },
      ],
    },
    {
      id: 'kite',
      name: 'Kite Labs',
      status: 'paused',
      industry: 'Software',
      city: 'Hyderabad',
      since: d(-340),
      openProjects: 0,
      notes: 'Paused until their next funding round.',
      contacts: [
        { id: 'kite-1', name: 'Sara Thomas', email: 'sara@kite.example', role: 'Product manager' },
      ],
    },
    {
      id: 'monsoon',
      name: 'Monsoon Films',
      status: 'completed',
      industry: 'Media',
      city: 'Kochi',
      since: d(-520),
      openProjects: 0,
      contacts: [
        { id: 'monsoon-1', name: 'Arjun Nair', email: 'arjun@monsoon.example', role: 'Producer' },
      ],
    },
  ];

  const proposals: SampleProposal[] = [
    {
      id: 'p-1',
      title: 'Spring campaign landing pages',
      clientId: 'northwind',
      amount: 6500,
      status: 'sent',
      sentOn: d(-3),
    },
    {
      id: 'p-2',
      title: 'Member app redesign',
      clientId: 'atlas',
      amount: 8000,
      status: 'sent',
      sentOn: d(-9),
    },
    {
      id: 'p-3',
      title: 'Menu and packaging design',
      clientId: 'bluebird',
      amount: 2500,
      status: 'sent',
      sentOn: d(-1),
    },
    {
      id: 'p-4',
      title: 'Newsletter template',
      clientId: 'lumen',
      amount: 1500,
      status: 'sent',
      sentOn: d(-5),
    },
    {
      id: 's-1',
      title: 'Brand identity',
      clientId: 'bluebird',
      amount: 4000,
      status: 'signed',
      sentOn: d(-10),
      signedOn: d(-2),
    },
    {
      id: 's-2',
      title: 'Q3 email series',
      clientId: 'northwind',
      amount: 5000,
      status: 'signed',
      sentOn: d(-14),
      signedOn: d(-6),
    },
    {
      id: 's-3',
      title: 'Project photography',
      clientId: 'lumen',
      amount: 3000,
      status: 'signed',
      sentOn: d(-20),
      signedOn: d(-10),
    },
  ];

  const invoices: SampleInvoice[] = [
    {
      id: 'inv-16',
      number: 'INV-016',
      clientId: 'atlas',
      amount: 1100,
      status: 'draft',
      issuedOn: d(0),
      dueOn: d(14),
    },
    {
      id: 'inv-15',
      number: 'INV-015',
      clientId: 'bluebird',
      amount: 1000,
      status: 'due',
      issuedOn: d(-1),
      dueOn: d(14),
    },
    {
      id: 'inv-14',
      number: 'INV-014',
      clientId: 'northwind',
      amount: 2400,
      status: 'due',
      issuedOn: d(-10),
      dueOn: d(4),
    },
    {
      id: 'inv-13',
      number: 'INV-013',
      clientId: 'lumen',
      amount: 1800,
      status: 'overdue',
      issuedOn: d(-17),
      dueOn: d(-3),
    },
    {
      id: 'inv-12',
      number: 'INV-012',
      clientId: 'atlas',
      amount: 3200,
      status: 'due',
      issuedOn: d(-5),
      dueOn: d(9),
    },
    {
      id: 'inv-11',
      number: 'INV-011',
      clientId: 'monsoon',
      amount: 1000,
      status: 'overdue',
      issuedOn: d(-26),
      dueOn: d(-12),
    },
    {
      id: 'inv-10',
      number: 'INV-010',
      clientId: 'northwind',
      amount: 1600,
      status: 'paid',
      issuedOn: d(-16),
      dueOn: d(-2),
      paidOn: d(-2),
    },
    {
      id: 'inv-09',
      number: 'INV-009',
      clientId: 'atlas',
      amount: 900,
      status: 'paid',
      issuedOn: d(-19),
      dueOn: d(-5),
      paidOn: d(-5),
    },
    {
      id: 'inv-08',
      number: 'INV-008',
      clientId: 'lumen',
      amount: 1200,
      status: 'paid',
      issuedOn: d(-22),
      dueOn: d(-8),
      paidOn: d(-8),
    },
    {
      id: 'inv-07',
      number: 'INV-007',
      clientId: 'monsoon',
      amount: 700,
      status: 'paid',
      issuedOn: d(-26),
      dueOn: d(-12),
      paidOn: d(-12),
    },
    {
      id: 'inv-06',
      number: 'INV-006',
      clientId: 'kite',
      amount: 500,
      status: 'paid',
      issuedOn: d(-30),
      dueOn: d(-16),
      paidOn: d(-16),
    },
    {
      id: 'inv-05',
      number: 'INV-005',
      clientId: 'northwind',
      amount: 800,
      status: 'paid',
      issuedOn: d(-35),
      dueOn: d(-21),
      paidOn: d(-21),
    },
    {
      id: 'inv-04',
      number: 'INV-004',
      clientId: 'atlas',
      amount: 500,
      status: 'paid',
      issuedOn: d(-41),
      dueOn: d(-27),
      paidOn: d(-27),
    },
    {
      id: 'inv-03',
      number: 'INV-003',
      clientId: 'northwind',
      amount: 4200,
      status: 'paid',
      issuedOn: d(-84),
      dueOn: d(-70),
      paidOn: d(-70),
    },
    {
      id: 'inv-02',
      number: 'INV-002',
      clientId: 'kite',
      amount: 2600,
      status: 'paid',
      issuedOn: d(-134),
      dueOn: d(-120),
      paidOn: d(-120),
    },
    {
      id: 'inv-01',
      number: 'INV-001',
      clientId: 'monsoon',
      amount: 5400,
      status: 'paid',
      issuedOn: d(-214),
      dueOn: d(-200),
      paidOn: d(-200),
    },
  ];

  const activities: SampleActivity[] = [
    { id: 'a-1', clientId: 'northwind', kind: 'payment', text: 'Paid INV-010', at: d(-2) },
    {
      id: 'a-2',
      clientId: 'northwind',
      kind: 'proposal',
      text: 'You sent “Spring campaign landing pages”',
      at: d(-3),
    },
    {
      id: 'a-3',
      clientId: 'northwind',
      kind: 'call',
      text: 'Call with Priya about the Q3 emails',
      at: d(-7),
    },
    { id: 'a-4', clientId: 'northwind', kind: 'invoice', text: 'You sent INV-014', at: d(-10) },
    { id: 'a-5', clientId: 'lumen', kind: 'email', text: 'Reminder sent for INV-013', at: d(-1) },
    { id: 'a-6', clientId: 'lumen', kind: 'payment', text: 'Paid INV-008', at: d(-8) },
    {
      id: 'a-7',
      clientId: 'bluebird',
      kind: 'proposal',
      text: 'Signed “Brand identity”',
      at: d(-2),
    },
    {
      id: 'a-8',
      clientId: 'bluebird',
      kind: 'note',
      text: 'Shared the onboarding questionnaire',
      at: d(-11),
    },
    {
      id: 'a-9',
      clientId: 'atlas',
      kind: 'proposal',
      text: 'You sent “Member app redesign”',
      at: d(-9),
    },
    { id: 'a-10', clientId: 'atlas', kind: 'payment', text: 'Paid INV-009', at: d(-5) },
    { id: 'a-11', clientId: 'kite', kind: 'note', text: 'Work paused by the client', at: d(-25) },
    {
      id: 'a-12',
      clientId: 'monsoon',
      kind: 'email',
      text: 'Second reminder sent for INV-011',
      at: d(-4),
    },
  ];

  return { clients, proposals, invoices, activities, hoursThisWeek: 12.5 };
}

export interface ClientMoney {
  owed: number;
  overdue: number;
  paidLast12Months: number;
}

export function clientMoney(world: SampleWorld, clientId: string, now: Date): ClientMoney {
  const yearAgo = now.getTime() - 365 * DAY_MS;
  let owed = 0;
  let overdue = 0;
  let paidLast12Months = 0;
  for (const invoice of world.invoices) {
    if (invoice.clientId !== clientId) continue;
    if (invoice.status === 'due' || invoice.status === 'overdue') owed += invoice.amount;
    if (invoice.status === 'overdue') overdue += invoice.amount;
    if (
      invoice.status === 'paid' &&
      invoice.paidOn &&
      new Date(invoice.paidOn).getTime() >= yearAgo
    ) {
      paidLast12Months += invoice.amount;
    }
  }
  return { owed, overdue, paidLast12Months };
}

/** The status a client's money is in, for list badges: overdue beats due. */
export function clientMoneyStatus(money: ClientMoney): 'overdue' | 'due' | null {
  if (money.overdue > 0) return 'overdue';
  if (money.owed > 0) return 'due';
  return null;
}
