'use client';

import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { Alert, Badge, Button, Card, Input, type BadgeVariant } from '@scaleos/ui';
import { humanize } from '@/lib/format';

export const selectClass =
  'h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-base text-text sm:h-10 sm:text-sm';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm text-text-muted sm:text-base">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Section({
  title,
  description,
  children,
  flush = true,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section aria-label={title}>
      <Card
        flush={flush}
        header={
          <>
            <h2 className="text-lg font-semibold">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-text-muted">{description}</p> : null}
          </>
        }
      >
        {flush ? <ul className="divide-y divide-border">{children}</ul> : children}
      </Card>
    </section>
  );
}

export function Row({
  title,
  detail,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        {detail ? <div className="mt-0.5 break-words text-sm text-text-muted">{detail}</div> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </li>
  );
}

export function Loading() {
  return (
    <div role="status" aria-label="Loading" className="space-y-2">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="h-12 animate-pulse rounded-md bg-surface-sunken" />
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Alert variant="danger" title="This could not be loaded">
      <p>{message}</p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
        Try again
      </Button>
    </Alert>
  );
}

export function ErrorText({ message }: { message: string | null }) {
  return message ? <Alert variant="danger">{message}</Alert> : null;
}

const STATUS_VARIANTS: Record<string, BadgeVariant> = {
  active: 'success',
  trialing: 'info',
  past_due: 'warning',
  suspended: 'danger',
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={STATUS_VARIANTS[status] ?? 'neutral'}>{humanize(status)}</Badge>;
}

export function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        className={selectClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

export function LimitInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Input
      label="Limit"
      inputMode="numeric"
      value={value}
      placeholder="Unlimited"
      hint="Leave empty for unlimited."
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function ReasonInput({
  value,
  onChange,
  required = false,
}: {
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  return (
    <Input
      label={required ? 'Reason' : 'Reason (optional)'}
      value={value}
      required={required}
      minLength={3}
      maxLength={300}
      hint="Kept in the owner audit log. Customers do not see it."
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** Native modal dialog, so focus is trapped and Escape closes it. */
export function Dialog({
  title,
  confirmLabel,
  danger = false,
  busy,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy) onConfirm();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-border bg-surface p-0 text-text shadow-e3 backdrop:bg-overlay"
    >
      <form onSubmit={submit}>
        <h2 id={titleId} className="border-b border-border px-5 py-4 text-lg font-semibold">
          {title}
        </h2>
        <div className="space-y-4 px-5 py-4 text-sm">
          {children}
          <ErrorText message={error} />
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="mb-4 text-center text-sm font-semibold text-primary">ScaleOs Owner Console</p>
        <Card elevation={2}>
          <div className="space-y-5 p-1 sm:p-3">
            <div>
              <h1 className="text-2xl font-bold">{title}</h1>
              <p className="mt-1.5 text-sm text-text-muted">{description}</p>
            </div>
            {children}
          </div>
        </Card>
      </div>
    </main>
  );
}
