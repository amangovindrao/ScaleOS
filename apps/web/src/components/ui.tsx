'use client';

import Link from 'next/link';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Badge,
  buttonClassName,
  cn,
  type BadgeVariant,
  type ButtonSize,
  type ButtonVariant,
} from '@scaleon/ui';
import { ApiClientError, describeError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { Icon, type IconName } from './icons';

/* ------------------------------------------------------------------ page structure */

export function PageHeader({
  title,
  description,
  actions,
  back,
  meta,
}: {
  title: string;
  description?: ReactNode;
  /** Keep to one primary action per screen. */
  actions?: ReactNode;
  back?: { href: string; label: string };
  meta?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back ? (
          <Link
            href={back.href}
            className="mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-md text-sm font-semibold text-text-muted hover:text-primary sm:min-h-0"
          >
            <Icon name="arrowLeft" className="h-4 w-4" />
            {back.label}
          </Link>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-text sm:text-3xl">
            {title}
          </h1>
          {meta}
        </div>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm text-text-muted sm:text-base">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 [&>*]:w-full sm:[&>*]:w-auto">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function LinkButton({
  href,
  children,
  variant = 'primary',
  size = 'md',
  className,
  icon,
}: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  icon?: IconName;
}) {
  return (
    <Link href={href} className={buttonClassName({ variant, size, className })}>
      {icon ? <Icon name={icon} className="h-4 w-4" /> : null}
      {children}
    </Link>
  );
}

/* ------------------------------------------------------------------ forms (flat) */

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-semibold text-text">{label}</span>
      {children}
      {hint ? <span className="text-xs text-text-subtle">{hint}</span> : null}
      {error ? <span className="text-xs font-medium text-danger">{error}</span> : null}
    </label>
  );
}

const controlBase =
  'w-full rounded-md border border-border-strong bg-surface text-base text-text sm:text-sm focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60';

export const inputClass = `h-11 px-3 placeholder:text-text-subtle sm:h-10 ${controlBase}`;

export const selectClass = `h-11 px-3 sm:h-10 ${controlBase}`;

export const textareaClass = `min-h-20 px-3 py-2 placeholder:text-text-subtle ${controlBase}`;

/* ------------------------------------------------------------------ feedback states */

export function EmptyState({
  title,
  description,
  action,
  icon = 'inbox',
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border-strong/70 bg-surface px-6 py-12 text-center">
      <span
        aria-hidden="true"
        className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-primary-soft text-primary shadow-e2 [transform:perspective(300px)_rotateX(12deg)]"
      >
        <Icon name={icon} className="h-7 w-7" />
      </span>
      <p className="font-display text-lg font-semibold text-text">{title}</p>
      <p className="mt-1 max-w-md text-sm text-text-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger"
    >
      <span>{message}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-9 rounded-md px-2 py-1 font-semibold underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** Permission-denied state: says what is missing and who can grant it, without permission keys. */
export function NoAccess({ what, role }: { what: string; role: string }) {
  return (
    <EmptyState
      icon="roles"
      title={`You don’t have access to ${what}`}
      description={`Ask a workspace owner or admin to give you the “${role}” role, or a role that includes ${what}.`}
    />
  );
}

/** Full error state for a section or page: what happened, how to recover, and a support reference. */
export function ErrorState({
  title = 'We couldn’t load this',
  error,
  onRetry,
  headingLevel = 2,
}: {
  title?: string;
  error: unknown;
  onRetry?: () => void;
  /** Use 1 when the error replaces the whole page. */
  headingLevel?: 1 | 2;
}) {
  const requestId = error instanceof ApiClientError ? error.requestId : null;
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-lg border border-danger/25 bg-surface px-6 py-10 text-center shadow-e1"
    >
      <span
        aria-hidden="true"
        className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-danger-soft text-danger"
      >
        <Icon name="alert" className="h-6 w-6" />
      </span>
      <Heading className="font-display text-lg font-semibold text-text">{title}</Heading>
      <p className="mt-1 max-w-md text-sm text-text-muted">{describeError(error)}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className={buttonClassName({ variant: 'secondary', className: 'mt-5' })}
        >
          <Icon name="refresh" className="h-4 w-4" />
          Try again
        </button>
      ) : null}
      {requestId ? (
        <p className="mt-4 text-xs text-text-subtle">
          Reference for support: <span className="select-all font-mono">{requestId}</span>
        </p>
      ) : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-surface-sunken', className)}
    />
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className="h-11 w-full" />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ data display */

export function Money({
  amount,
  currency,
  locale,
  compact,
  className,
}: {
  amount: number;
  currency: string;
  locale?: string;
  compact?: boolean;
  className?: string;
}) {
  const full = formatMoney(amount, { currency, locale });
  if (!compact) return <span className={cn('money', className)}>{full}</span>;
  return (
    <span className={cn('money', className)}>
      <span aria-hidden="true">{formatMoney(amount, { currency, locale, compact: true })}</span>
      <span className="sr-only">{full}</span>
    </span>
  );
}

export type StatusKey =
  | 'paid'
  | 'due'
  | 'overdue'
  | 'draft'
  | 'sent'
  | 'signed'
  | 'active'
  | 'onboarding'
  | 'paused'
  | 'completed'
  | 'archived';

const STATUS: Record<StatusKey, { label: string; variant: BadgeVariant }> = {
  paid: { label: 'Paid', variant: 'paid' },
  due: { label: 'Due', variant: 'due' },
  overdue: { label: 'Overdue', variant: 'overdue' },
  draft: { label: 'Draft', variant: 'neutral' },
  sent: { label: 'Sent', variant: 'info' },
  signed: { label: 'Signed', variant: 'primary' },
  active: { label: 'Active', variant: 'paid' },
  onboarding: { label: 'Onboarding', variant: 'info' },
  paused: { label: 'Paused', variant: 'due' },
  completed: { label: 'Completed', variant: 'neutral' },
  archived: { label: 'Archived', variant: 'neutral' },
};

export function statusLabel(status: StatusKey): string {
  return STATUS[status].label;
}

export function StatusBadge({ status, className }: { status: StatusKey; className?: string }) {
  const { label, variant } = STATUS[status];
  return (
    <Badge variant={variant} className={className}>
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
      {label}
    </Badge>
  );
}

/** Marks numbers that are examples, not the user's real data. */
export function SampleDataTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-border-strong bg-surface px-2.5 py-0.5 text-xs font-semibold text-text-muted',
        className,
      )}
    >
      <Icon name="info" className="h-3.5 w-3.5" />
      Sample data
    </span>
  );
}

/** Raised number tile. Becomes a link with a hover lift when `href` is set. */
export function StatTile({
  label,
  value,
  hint,
  href,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  href?: string;
  tone?: 'neutral' | 'paid' | 'due' | 'overdue' | 'primary';
}) {
  const toneBar: Record<typeof tone, string> = {
    neutral: 'bg-border-strong',
    paid: 'bg-paid-fill',
    due: 'bg-due-fill',
    overdue: 'bg-overdue-fill',
    primary: 'bg-primary',
  };
  const body = (
    <>
      <span
        aria-hidden="true"
        className={cn('absolute inset-x-0 top-0 h-1 rounded-t-lg', toneBar[tone])}
      />
      <span className="block text-sm font-medium text-text-muted">{label}</span>
      <span className="mt-1 block font-display text-2xl font-bold tracking-tight text-text sm:text-3xl">
        {value}
      </span>
      {hint ? <span className="mt-1 block text-xs text-text-subtle">{hint}</span> : null}
    </>
  );
  const base = 'relative block rounded-lg border border-border bg-surface px-5 pb-4 pt-5 shadow-e1';
  if (!href) return <div className={base}>{body}</div>;
  return (
    <Link
      href={href}
      className={cn(
        base,
        'transition-[box-shadow,transform] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-e2',
      )}
    >
      {body}
    </Link>
  );
}

/* ------------------------------------------------------------------ tabs */

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

/** WAI-ARIA tabs with automatic activation: arrow keys, Home and End move between tabs. */
export function Tabs({
  tabs,
  label,
  initial,
}: {
  tabs: TabItem[];
  label: string;
  initial?: string;
}) {
  const baseId = useId();
  const [active, setActive] = useState(initial ?? tabs[0]?.id ?? '');
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const focusIndex = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    setActive(tabs[next]!.id);
    refs.current[next]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight') focusIndex(index + 1);
    else if (event.key === 'ArrowLeft') focusIndex(index - 1);
    else if (event.key === 'Home') focusIndex(0);
    else if (event.key === 'End') focusIndex(tabs.length - 1);
    else return;
    event.preventDefault();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label={label}
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {tabs.map((tab, index) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(tab.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                '-mb-px min-h-11 whitespace-nowrap border-b-2 px-4 text-sm font-semibold transition-colors',
                selected
                  ? 'border-primary text-primary'
                  : 'border-transparent text-text-muted hover:text-text',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${baseId}-panel-${tab.id}`}
          aria-labelledby={`${baseId}-tab-${tab.id}`}
          hidden={tab.id !== active}
          tabIndex={0}
          className="pt-5 focus-visible:outline-offset-4"
        >
          {tab.id === active ? tab.content : null}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ dialogs (existing screens) */

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-overlay p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-surface shadow-e3">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-lg font-semibold text-text">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-subtle hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-4 px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className={buttonClassName({ variant: 'secondary' })}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={buttonClassName({ variant: 'danger' })}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm text-text-muted">{message}</p>
    </Modal>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-text-muted">
      <span className="tabular-nums">
        Page {page} of {pages} · {total} total
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          className={buttonClassName({ variant: 'secondary', size: 'sm' })}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          className={buttonClassName({ variant: 'secondary', size: 'sm' })}
        >
          Next
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ formatting (existing API) */

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    date,
  );
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

export function fullName(firstName: string, lastName: string, fallback: string): string {
  const name = `${firstName} ${lastName}`.trim();
  return name || fallback;
}
