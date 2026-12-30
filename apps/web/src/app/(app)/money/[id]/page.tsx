'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useAccess, useClients } from '@/components/flow/access';
import { SendAction } from '@/components/flow/documents';
import {
  Amount,
  CheckField,
  ConfirmAction,
  DialogForm,
  Facts,
  Gate,
  Muted,
  Opener,
  Panel,
  PdfLink,
  RecordPage,
  Row,
  Rows,
  SelectField,
  TextAreaField,
  TextField,
  TextLink,
  Totals,
  joined,
  useForm,
} from '@/components/flow/kit';
import { SavedLines } from '@/components/flow/lines';
import { PageHeader, StatusBadge } from '@/components/ui';
import { PAYMENT_METHODS, effectiveRules, isOpenInvoice, optional, post } from '@/lib/flow';
import type { Invoice, IssuedLink, TaxRule } from '@/lib/flow-types';
import { localDayKey } from '@/lib/format';
import { fromPaise, isPositiveAmount, toPaise } from '@/lib/money';
import { invoiceDisplayStatus } from '@/lib/money-path';
import { api } from '@/lib/api';
import { useApi, useResource } from '@/lib/use-resource';

const BACK = { href: '/money', label: 'All invoices' };

function RecordPayment({
  invoice,
  markPaid,
  onDone,
}: {
  invoice: Invoice;
  markPaid?: boolean;
  onDone: () => void;
}) {
  return (
    <Opener
      label={markPaid ? 'Mark as paid' : 'Record payment'}
      variant={markPaid ? 'primary' : 'secondary'}
    >
      {(close) => (
        <PaymentForm invoice={invoice} markPaid={markPaid} onDone={onDone} onClose={close} />
      )}
    </Opener>
  );
}

function PaymentForm({
  invoice,
  markPaid,
  onDone,
  onClose,
}: {
  invoice: Invoice;
  markPaid?: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const { sees } = useAccess();
  const today = localDayKey(new Date());
  const rules = useResource(sees('tax') ? 'tds-rules' : null, (signal) =>
    optional(true, () => api<{ items: TaxRule[] }>('/billing/tax-rules', { signal })),
  );
  const tdsRules = effectiveRules(rules.data?.items ?? [], 'tds', today);
  const [useTds, setUseTds] = useState(false);
  const form = useForm({
    amount: markPaid ? fromPaise(toPaise(invoice.balanceDue)) : '',
    method: 'bank_transfer',
    referenceNumber: '',
    paymentDate: '',
    tdsRule: tdsRules[0]?.ruleKey ?? '',
    tdsAmount: '',
  });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!isPositiveAmount(form.values.amount)) errors.amount = 'Enter the amount received.';
      if (useTds && !form.values.tdsRule) errors.tdsRule = 'Choose a TDS rule.';
      if (useTds && !isPositiveAmount(form.values.tdsAmount))
        errors.tdsAmount = 'Enter the TDS amount.';
      return errors;
    },
    async () => {
      await post('/finance/payments', {
        invoiceId: invoice.id,
        amount: form.values.amount.trim(),
        method: form.values.method,
        referenceNumber: form.values.referenceNumber.trim() || null,
        ...(form.values.paymentDate ? { paymentDate: form.values.paymentDate } : {}),
        idempotencyKey: crypto.randomUUID(),
        ...(useTds
          ? { tds: { ruleKey: form.values.tdsRule, amount: form.values.tdsAmount.trim() } }
          : {}),
      });
      onDone();
      onClose();
    },
  );
  return (
    <DialogForm
      title={markPaid ? 'Mark as paid' : 'Record a payment'}
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel={markPaid ? 'Mark as paid' : 'Record payment'}
    >
      <Muted>
        Balance due <Amount value={invoice.balanceDue} currency={invoice.currency} />
      </Muted>
      <TextField label="Amount received" required inputMode="decimal" {...form.bind('amount')} />
      <SelectField label="How they paid" options={PAYMENT_METHODS} {...form.bind('method')} />
      <TextField label="Reference (optional)" maxLength={160} {...form.bind('referenceNumber')} />
      <TextField label="Paid on (optional)" type="date" {...form.bind('paymentDate')} />
      {tdsRules.length > 0 ? (
        <>
          <CheckField
            label="The client deducted TDS"
            checked={useTds}
            onChange={(event) => setUseTds(event.target.checked)}
          />
          {useTds ? (
            <>
              <SelectField
                label="TDS rule"
                options={tdsRules.map((rule) => ({
                  value: rule.ruleKey,
                  label: `${rule.label} (${rule.sectionCode ?? rule.ruleKey})`,
                }))}
                {...form.bind('tdsRule')}
              />
              <TextField
                label="TDS amount"
                required
                inputMode="decimal"
                {...form.bind('tdsAmount')}
              />
            </>
          ) : null}
        </>
      ) : null}
    </DialogForm>
  );
}

function CreditNote({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  return (
    <Opener label="Credit note">
      {(close) => <CreditForm invoice={invoice} onDone={onDone} onClose={close} />}
    </Opener>
  );
}

function CreditForm({
  invoice,
  onDone,
  onClose,
}: {
  invoice: Invoice;
  onDone: () => void;
  onClose: () => void;
}) {
  const form = useForm({ reason: '', description: 'Credit', quantity: '1', unitPrice: '' });
  const onSubmit = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (!form.values.reason.trim()) errors.reason = 'Say why you are crediting this invoice.';
      if (!form.values.description.trim()) errors.description = 'Describe the credit.';
      if (!isPositiveAmount(form.values.unitPrice))
        errors.unitPrice = 'Enter an amount like 1000.00.';
      return errors;
    },
    async () => {
      const note = await post<{ id: string }>('/finance/credit-notes', {
        invoiceId: invoice.id,
        reason: form.values.reason.trim(),
        lines: [
          {
            description: form.values.description.trim(),
            quantity: form.values.quantity.trim() || '1',
            unitPrice: form.values.unitPrice.trim(),
            ...(invoice.taxDetail?.lines[0]?.ruleKey
              ? { taxRuleKey: invoice.taxDetail.lines[0].ruleKey }
              : {}),
          },
        ],
      });
      await post(`/finance/credit-notes/${note.id}/issue`);
      onDone();
      onClose();
    },
  );
  return (
    <DialogForm
      title="Issue a credit note"
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Issue credit note"
    >
      <TextAreaField label="Reason" required maxLength={1000} {...form.bind('reason')} />
      <TextField label="Description" required maxLength={500} {...form.bind('description')} />
      <TextField
        label="Amount before tax"
        required
        inputMode="decimal"
        {...form.bind('unitPrice')}
      />
    </DialogForm>
  );
}

function InvoiceDetail({ invoice, reload }: { invoice: Invoice; reload: () => void }) {
  const { may, day } = useAccess();
  const clients = useClients();
  const [now] = useState(() => new Date());
  const reminders = useApi<{
    items: Array<{
      id: string;
      kind: string;
      status: string;
      sentAt: string | null;
      createdAt: string;
    }>;
  }>(`/billing/reminders?invoiceId=${invoice.id}`);
  const open = isOpenInvoice(invoice.status);
  const client = clients.clients.find((item) => item.id === invoice.clientId);

  return (
    <div className="space-y-6">
      <PageHeader
        back={BACK}
        title={invoice.invoiceNumber}
        meta={<StatusBadge status={invoiceDisplayStatus(invoice, now)} />}
        description={joined(clients.nameOf(invoice.clientId), `Due ${day(invoice.dueDate)}`)}
        actions={
          <>
            {invoice.status === 'draft' && may('invoices', 'finance.invoices.update') ? (
              <ConfirmAction
                label="Issue"
                variant="primary"
                title="Issue this invoice?"
                message="The number is locked and the client can be asked to pay."
                onConfirm={async () => {
                  await post(`/finance/invoices/${invoice.id}/issue`);
                  reload();
                }}
              />
            ) : null}
            {open && may('invoices', 'finance.invoices.send') ? (
              <SendAction<{ link: IssuedLink }>
                path={`/billing/invoices/${invoice.id}/send`}
                noun="invoice"
                email={client?.email}
                onSent={() => reload()}
              />
            ) : null}
            <PdfLink path={`/billing/invoices/${invoice.id}/pdf`} />
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        {open && may('invoices', 'finance.payments.create') ? (
          <>
            <RecordPayment invoice={invoice} onDone={reload} />
            <RecordPayment invoice={invoice} markPaid onDone={reload} />
          </>
        ) : null}
        {open && may('invoices', 'finance.credit_notes.create') ? (
          <CreditNote invoice={invoice} onDone={reload} />
        ) : null}
        {open && may('invoices', 'finance.invoices.send') ? (
          <ConfirmAction
            label="Send reminder"
            title="Send a reminder?"
            message="We’ll email the client a link to this invoice."
            onConfirm={async () => {
              await post(`/billing/invoices/${invoice.id}/remind`);
              reminders.reload();
            }}
          />
        ) : null}
        {invoice.status === 'draft' && may('invoices', 'finance.invoices.update') ? (
          <ConfirmAction
            label="Cancel"
            danger
            reason={1000}
            title="Cancel this draft?"
            message="The draft stays on record as cancelled."
            onConfirm={async (reason) => {
              await post(`/finance/invoices/${invoice.id}/cancel`, { reason });
              reload();
            }}
          />
        ) : null}
      </div>

      <Panel title="Details">
        <Facts
          items={[
            invoice.clientId
              ? [
                  'Client',
                  <TextLink key="c" href={`/clients/${invoice.clientId}`}>
                    {clients.nameOf(invoice.clientId) ?? 'Client'}
                  </TextLink>,
                ]
              : null,
            invoice.projectId
              ? [
                  'Project',
                  <TextLink key="p" href={`/projects/${invoice.projectId}`}>
                    Open project
                  </TextLink>,
                ]
              : null,
            ['Issued', invoice.issuedAt ? day(invoice.issuedAt) : 'Not issued'],
            ['Due', day(invoice.dueDate)],
            ['Paid', <Amount key="paid" value={invoice.amountPaid} currency={invoice.currency} />],
            [
              'Balance',
              <Amount key="bal" value={invoice.balanceDue} currency={invoice.currency} />,
            ],
          ]}
        />
      </Panel>

      <Panel title="Items">
        <SavedLines
          currency={invoice.currency}
          lines={invoice.items.map((item) => ({
            id: item.id,
            name: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: item.discountPercent,
            tax: item.taxRatePercent,
            total: item.totalAmount,
          }))}
        />
        <Totals
          rows={[
            ['Subtotal', <Amount key="s" value={invoice.subtotal} currency={invoice.currency} />],
            invoice.taxTotal !== '0' && [
              'Tax',
              <Amount key="t" value={invoice.taxTotal} currency={invoice.currency} />,
            ],
            ['Total', <Amount key="a" value={invoice.total} currency={invoice.currency} />, true],
            ['Paid', <Amount key="p" value={invoice.amountPaid} currency={invoice.currency} />],
            [
              'Balance due',
              <Amount key="b" value={invoice.balanceDue} currency={invoice.currency} />,
              true,
            ],
          ]}
        />
        {invoice.taxDetail?.regime === 'gst' ? (
          <Facts
            items={[
              [
                'CGST',
                <Amount key="c" value={invoice.taxDetail.cgst} currency={invoice.currency} />,
              ],
              [
                'SGST',
                <Amount key="s" value={invoice.taxDetail.sgst} currency={invoice.currency} />,
              ],
              [
                'IGST',
                <Amount key="i" value={invoice.taxDetail.igst} currency={invoice.currency} />,
              ],
            ]}
          />
        ) : null}
      </Panel>

      {invoice.payments.length > 0 ? (
        <Panel title="Payments" flush>
          <Rows label="Payments">
            {invoice.payments.map((payment) => (
              <Row
                key={payment.id}
                title={payment.receiptNumber}
                meta={joined(
                  day(payment.paymentDate),
                  payment.method.replace('_', ' '),
                  payment.referenceNumber,
                )}
                aside={
                  <Amount
                    value={payment.amount}
                    currency={payment.currency}
                    className="font-semibold text-text"
                  />
                }
              />
            ))}
          </Rows>
        </Panel>
      ) : null}

      {invoice.creditNotes.length > 0 ? (
        <Panel title="Credit notes" flush>
          <Rows label="Credit notes">
            {invoice.creditNotes.map((note) => (
              <Row
                key={note.id}
                title={note.creditNoteNumber}
                meta={note.reason}
                aside={
                  <>
                    <Amount value={note.total} currency={note.currency} />
                    <StatusBadge status={note.status} />
                  </>
                }
              />
            ))}
          </Rows>
        </Panel>
      ) : null}

      {invoice.tds.length > 0 ? (
        <Panel title="TDS">
          {invoice.tds.map((row) => (
            <p key={row.id} className="text-sm text-text">
              {row.sectionCode}: <Amount value={row.amount} currency={invoice.currency} />
            </p>
          ))}
        </Panel>
      ) : null}

      <Panel title="Reminder history" flush>
        {!reminders.data ? (
          <div className="p-4">
            <Muted>{reminders.error ? 'We couldn’t load reminders.' : 'Loading…'}</Muted>
          </div>
        ) : reminders.data.items.length === 0 ? (
          <div className="p-4">
            <Muted>No reminders yet.</Muted>
          </div>
        ) : (
          <Rows label="Reminders">
            {reminders.data.items.map((item) => (
              <Row
                key={item.id}
                title={item.kind}
                meta={joined(item.status, item.sentAt ? day(item.sentAt) : day(item.createdAt))}
              />
            ))}
          </Rows>
        )}
      </Panel>
    </div>
  );
}

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useApi<Invoice>(`/finance/invoices/${encodeURIComponent(id)}`);
  return (
    <Gate area="invoices" title="Invoice" back={BACK}>
      <RecordPage resource={resource} noun="invoice" back={BACK}>
        {(invoice) => <InvoiceDetail invoice={invoice} reload={resource.reload} />}
      </RecordPage>
    </Gate>
  );
}
