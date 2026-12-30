'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  Input,
  buttonClassName,
  cn,
  type ButtonVariant,
  type InputProps,
} from '@scaleos/ui';
import { ApiClientError, buildQuery, describeError } from '@/lib/api';
import { AREAS, pdfHref, type Area } from '@/lib/flow';
import type { DataPage, ItemsPage } from '@/lib/flow-types';
import { plural } from '@/lib/format';
import type { MoneyValue } from '@/lib/money';
import { buildSectionNav } from '@/lib/navigation';
import { useApi, type Resource, type useAction } from '@/lib/use-resource';
import { Icon, type IconName } from '../icons';
import {
  EmptyState,
  ErrorBanner,
  ErrorState,
  LinkButton,
  Money,
  NoAccess,
  PageHeader,
  Pagination,
  Skeleton,
  TableSkeleton,
  inputClass,
  selectClass,
  statusLabel,
  textareaClass,
} from '../ui';
import { useAccess } from './access';

/* ------------------------------------------------------------------ access and loading */

const AREA_COPY: Record<Area, { what: string; role: string }> = {
  clients: { what: 'clients', role: 'Account & Client Manager' },
  leads: { what: 'leads', role: 'Sales & CRM Manager' },
  services: { what: 'services', role: 'Sales & CRM Manager' },
  proposals: { what: 'proposals', role: 'Sales & CRM Manager' },
  contracts: { what: 'contracts', role: 'Sales & CRM Manager' },
  projects: { what: 'projects', role: 'Project Manager' },
  tasks: { what: 'tasks', role: 'Project Manager' },
  time: { what: 'time tracking', role: 'Team Member' },
  changeOrders: { what: 'change requests', role: 'Project Manager' },
  invoices: { what: 'invoices', role: 'Finance Manager' },
  tax: { what: 'tax rules', role: 'Finance Manager' },
  gateways: { what: 'payment gateways', role: 'Finance Manager' },
};

export type Back = { href: string; label: string };

export function NotInPlan({ what }: { what: string }) {
  return (
    <EmptyState
      icon="info"
      title={`Your plan doesn’t include ${what}`}
      description="Ask your workspace owner about turning this on."
    />
  );
}

/** Renders children only for people allowed in. `permission` overrides the area's read permission. */
export function Gate({
  area,
  title,
  permission,
  what,
  back,
  children,
}: {
  area: Area;
  title: string;
  permission?: string;
  what?: string;
  back?: Back;
  children: ReactNode;
}) {
  const { can, hasFeature } = useAccess();
  const copy = AREA_COPY[area];
  const allowed = can(permission ?? AREAS[area].permission);
  const enabled = hasFeature(AREAS[area].feature);
  if (allowed && enabled) return <>{children}</>;
  return (
    <div className="space-y-6">
      <PageHeader title={title} back={back} />
      {allowed ? (
        <NotInPlan what={copy.what} />
      ) : (
        <NoAccess what={what ?? copy.what} role={copy.role} />
      )}
    </div>
  );
}

export function Loaded<T>({
  resource,
  title,
  children,
}: {
  resource: Resource<T>;
  title?: string;
  children: (data: T) => ReactNode;
}) {
  if (resource.error)
    return <ErrorState title={title} error={resource.error} onRetry={resource.reload} />;
  if (resource.data === undefined) return <TableSkeleton rows={3} />;
  return <>{children(resource.data)}</>;
}

/** A whole page built from one record, with loading, not-found and error states. */
export function RecordPage<T>({
  resource,
  noun,
  back,
  children,
}: {
  resource: Resource<T>;
  noun: string;
  back: Back;
  children: (data: T) => ReactNode;
}) {
  const { error } = resource;
  if (error) {
    const missing =
      error instanceof ApiClientError && (error.status === 404 || error.status === 400);
    const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
    return (
      <div className="space-y-6">
        <PageHeader title={missing ? `${Noun} not found` : Noun} back={back} />
        {missing ? (
          <EmptyState
            icon="search"
            title={`We couldn’t find that ${noun}`}
            description="It may have been removed, or the link is wrong."
            action={<LinkButton href={back.href}>See all {noun}s</LinkButton>}
          />
        ) : (
          <ErrorState
            title={`We couldn’t load this ${noun}`}
            error={error}
            onRetry={resource.reload}
          />
        )}
      </div>
    );
  }
  if (resource.data === undefined) {
    return (
      <div className="space-y-6" role="status" aria-label="Loading">
        <Skeleton className="h-10 w-64 max-w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  return <>{children(resource.data)}</>;
}

/* ------------------------------------------------------------------ layout */

export function SectionNav({ section }: { section: 'clients' | 'proposals' | 'money' }) {
  const { ctx, mode } = useAccess();
  const pathname = usePathname();
  const items = buildSectionNav(section, mode, ctx);
  if (items.length === 0) return null;
  const labels = {
    clients: 'Clients section',
    proposals: 'Proposals section',
    money: 'Money section',
  };
  return (
    <nav aria-label={labels[section]} className="flex flex-wrap gap-1 border-b border-border">
      {items.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.id}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-semibold transition-colors sm:px-4',
              active
                ? 'border-primary text-primary'
                : 'border-transparent text-text-muted hover:text-text',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Panel({
  title,
  description,
  actions,
  flush,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="min-w-0 rounded-lg border border-border bg-surface shadow-e1"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 id={id} className="font-display text-base font-semibold text-text">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-sm text-text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className={flush ? undefined : 'space-y-4 px-4 py-4 sm:px-5'}>{children}</div>
    </section>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="text-sm text-text-muted">{children}</p>;
}

export function Prose({ children }: { children: ReactNode }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text">{children}</p>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="break-words font-semibold text-primary underline-offset-2 hover:underline"
    >
      {children}
    </Link>
  );
}

export function Amount({
  value,
  currency,
  className,
}: {
  value: MoneyValue | null | undefined;
  currency?: string;
  className?: string;
}) {
  const access = useAccess();
  return (
    <Money
      amount={value}
      currency={currency ?? access.currency}
      locale={access.locale}
      className={className}
    />
  );
}

export function PdfLink({ path, label = 'Download PDF' }: { path: string; label?: string }) {
  return (
    <a href={pdfHref(path)} download className={buttonClassName({ variant: 'secondary' })}>
      <Icon name="download" className="h-4 w-4" />
      {label}
    </a>
  );
}

export function Facts({ items }: { items: Array<[string, ReactNode] | null | false> }) {
  const shown = items.filter((item): item is [string, ReactNode] => Boolean(item));
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {shown.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-semibold text-text-muted">{label}</dt>
          <dd className="mt-0.5 break-words text-text">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Totals({ rows }: { rows: Array<[string, ReactNode, boolean?] | null | false> }) {
  const shown = rows.filter((row): row is [string, ReactNode, boolean?] => Boolean(row));
  return (
    <dl className="ml-auto w-full max-w-sm space-y-1.5 text-sm">
      {shown.map(([label, value, strong]) => (
        <div
          key={label}
          className={cn(
            'flex justify-between gap-4',
            strong
              ? 'border-t border-border pt-2 text-base font-bold text-text'
              : 'text-text-muted',
          )}
        >
          <dt>{label}</dt>
          <dd className="text-right text-text">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One row of a record list. Stacks on phones. */
export function Row({
  title,
  href,
  meta,
  aside,
  children,
}: {
  title: ReactNode;
  href?: string;
  meta?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const body = (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="break-words font-semibold text-text">{title}</p>
          {meta ? <p className="mt-0.5 break-words text-sm text-text-muted">{meta}</p> : null}
        </div>
        {aside ? (
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
            {aside}
          </div>
        ) : null}
      </div>
      {children ? <div className="mt-2 space-y-2">{children}</div> : null}
    </>
  );
  return (
    <li>
      {href ? (
        <Link
          href={href}
          className="block px-4 py-3 transition-colors hover:bg-primary-soft/60 sm:px-5"
        >
          {body}
        </Link>
      ) : (
        <div className="px-4 py-3 sm:px-5">{body}</div>
      )}
    </li>
  );
}

export function Rows({
  label,
  children,
  framed,
}: {
  label: string;
  children: ReactNode;
  framed?: boolean;
}) {
  return (
    <ul
      aria-label={label}
      className={cn(
        'divide-y divide-border',
        framed && 'rounded-lg border border-border bg-surface shadow-e1',
      )}
    >
      {children}
    </ul>
  );
}

export const joined = (...parts: Array<string | null | undefined | false>) =>
  parts.filter(Boolean).join(' · ');

/* ------------------------------------------------------------------ lists */

export interface Option {
  value: string;
  label: string;
}

export const statusOptions = (values: readonly string[]): Option[] =>
  values.map((value) => ({ value, label: statusLabel(value) }));

/** Searchable, filterable, paged list backed by the API. */
export function ListView<T extends { id: string }>({
  path,
  noun,
  label,
  searchLabel,
  filter,
  empty,
  params,
  render,
}: {
  path: string;
  noun: string;
  label: string;
  searchLabel?: string;
  filter?: { label?: string; param?: string; all?: string; options: Option[] };
  empty: { title: string; description: string; icon?: IconName; action?: ReactNode };
  params?: Record<string, string>;
  render: (item: T) => ReactNode;
}) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  useEffect(() => {
    const next = typed.trim();
    if (next === search) return;
    const handle = setTimeout(() => {
      setSearch(next);
      setPage(1);
    }, 250);
    return () => clearTimeout(handle);
  }, [typed, search]);

  const resource = useApi<ItemsPage<T> | DataPage<T>>(
    `${path}${buildQuery({ ...params, search, [filter?.param ?? 'status']: status, page, pageSize })}`,
  );
  const data = resource.data;
  const rows = data ? ('items' in data ? data.items : data.data) : [];
  const filtering = search !== '' || status !== '';

  if (data && data.total === 0 && !filtering && typed === '') {
    return (
      <EmptyState
        icon={empty.icon}
        title={empty.title}
        description={empty.description}
        action={empty.action}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {searchLabel ? (
          <div className="relative sm:max-w-sm sm:flex-1">
            <label htmlFor={`${id}-q`} className="sr-only">
              {searchLabel}
            </label>
            <Icon
              name="search"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-subtle"
            />
            <input
              id={`${id}-q`}
              type="search"
              maxLength={120}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder={searchLabel}
              className={`${inputClass} pl-9`}
            />
          </div>
        ) : null}
        {filter ? (
          <div className="sm:w-52">
            <label htmlFor={`${id}-f`} className="sr-only">
              {filter.label ?? 'Status'}
            </label>
            <select
              id={`${id}-f`}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              className={selectClass}
            >
              <option value="">{filter.all ?? 'All statuses'}</option>
              {filter.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <p className="text-sm text-text-muted sm:ml-auto" aria-live="polite">
          {data ? plural(data.total, noun) : ''}
        </p>
      </div>

      {resource.error ? (
        <ErrorState
          title={`We couldn’t load your ${label.toLowerCase()}`}
          error={resource.error}
          onRetry={resource.reload}
        />
      ) : !data ? (
        <TableSkeleton rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="search"
          title={`No ${label.toLowerCase()} match`}
          description="Try different words or clear the filters."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setTyped('');
                setSearch('');
                setStatus('');
                setPage(1);
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <>
          <Rows label={label} framed>
            {rows.map((row) => (
              <Fragment key={row.id}>{render(row)}</Fragment>
            ))}
          </Rows>
          <Pagination page={page} pageSize={pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ forms */

export type Errors = Record<string, string>;

/** Form state with client checks, API field errors and a single in-flight submit. */
export function useForm<T extends Record<string, string>>(initial: T | (() => T)) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<T>) => setValues((prev) => ({ ...prev, ...patch }));
  const bind = (key: keyof T & string) => ({
    value: values[key] ?? '',
    error: errors[key],
    onChange: (event: { target: { value: string } }) => {
      const value = event.target.value;
      setValues((prev) => ({ ...prev, [key]: value }));
    },
  });

  const submit = (validate: () => Errors, action: () => Promise<unknown>) => (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    const next = validate();
    setErrors(next);
    setFormError(Object.keys(next).length > 0 ? 'Check the highlighted fields.' : null);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    action()
      .catch((error: unknown) => {
        if (error instanceof ApiClientError) setErrors(error.fieldErrors());
        setFormError(describeError(error));
      })
      .finally(() => setBusy(false));
  };

  return { values, set, bind, errors, formError, busy, submit };
}

export function TextField(props: InputProps) {
  return (
    <div className="min-w-0">
      <Input autoComplete="off" {...props} />
    </div>
  );
}

export function DecimalField(props: InputProps) {
  return <TextField inputMode="decimal" maxLength={14} {...props} />;
}

function Control({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (aria: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const describedBy =
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-text">
        {label}
      </label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-text-subtle">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type ControlProps = { label: string; hint?: string; error?: string };

export function SelectField({
  label,
  hint,
  error,
  options,
  placeholder,
  ...rest
}: ControlProps & {
  options: Option[];
  placeholder?: string;
} & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Control label={label} hint={hint} error={error}>
      {(aria) => (
        <select {...aria} {...rest} className={selectClass}>
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Control>
  );
}

export function TextAreaField({
  label,
  hint,
  error,
  rows = 3,
  ...rest
}: ControlProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Control label={label} hint={hint} error={error}>
      {(aria) => <textarea {...aria} rows={rows} {...rest} className={textareaClass} />}
    </Control>
  );
}

export function CheckField({
  label,
  hint,
  error,
  ...rest
}: Omit<ControlProps, 'label'> & { label: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm text-text sm:min-h-0">
        <input
          type="checkbox"
          {...rest}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
        />
        <span className="min-w-0 break-words">{label}</span>
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="pl-8 text-xs text-text-subtle">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="pl-8 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Grid({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 }) {
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2', cols === 3 && 'lg:grid-cols-3')}>
      {children}
    </div>
  );
}

/** A full-page form. */
export function FormPage({
  onSubmit,
  error,
  busy,
  submitLabel,
  cancelHref,
  children,
}: {
  onSubmit: (event: FormEvent) => void;
  error: string | null;
  busy: boolean;
  submitLabel: string;
  cancelHref: string;
  children: ReactNode;
}) {
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      {children}
      {error ? <ErrorBanner message={error} /> : null}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <LinkButton href={cancelHref} variant="secondary">
          Cancel
        </LinkButton>
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ dialogs */

/** Native modal dialog: traps focus, closes on Escape and returns focus. */
export function Dialog({
  title,
  onClose,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={cn(
        'm-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-border bg-surface p-0 text-left text-text shadow-e3 backdrop:bg-overlay',
        wide ? 'max-w-2xl' : 'max-w-lg',
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <h2 id={id} className="min-w-0 break-words text-lg font-semibold text-text">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-subtle hover:text-text"
        >
          <Icon name="close" className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-4 px-4 py-4 sm:px-5">{children}</div>
    </dialog>,
    document.body,
  );
}

export function DialogForm({
  title,
  onClose,
  onSubmit,
  error,
  busy,
  submitLabel,
  danger,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  error: string | null;
  busy: boolean;
  submitLabel: string;
  danger?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog title={title} onClose={onClose} wide={wide}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {children}
        {error ? <ErrorBanner message={error} /> : null}
        <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A button that opens a dialog. The dialog is mounted only while open, so each use starts fresh. */
export function Opener({
  label,
  ariaLabel,
  icon,
  variant = 'secondary',
  small,
  children,
}: {
  label: string;
  ariaLabel?: string;
  icon?: IconName;
  variant?: ButtonVariant;
  small?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant}
        size={small ? 'sm' : 'md'}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {icon ? <Icon name={icon} className="h-4 w-4" /> : null}
        {label}
      </Button>
      {open ? children(() => setOpen(false)) : null}
    </>
  );
}

/** Confirms an action, optionally asking for a reason. */
export function ConfirmAction({
  label,
  ariaLabel,
  title,
  message,
  confirmLabel,
  reason,
  danger,
  small,
  variant,
  onConfirm,
}: {
  label: string;
  ariaLabel?: string;
  title: string;
  message: string;
  confirmLabel?: string;
  /** Maximum length when a reason is required. */
  reason?: number;
  danger?: boolean;
  small?: boolean;
  variant?: ButtonVariant;
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  return (
    <Opener label={label} ariaLabel={ariaLabel} small={small} variant={variant}>
      {(close) => (
        <ConfirmBody
          title={title}
          message={message}
          confirmLabel={confirmLabel ?? label}
          reason={reason}
          danger={danger}
          onClose={close}
          onConfirm={onConfirm}
        />
      )}
    </Opener>
  );
}

export function ConfirmBody({
  title,
  message,
  confirmLabel,
  reason,
  danger,
  onClose,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  reason?: number;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  const form = useForm({ reason: '' });
  const onSubmit = form.submit(
    (): Errors => (reason && !form.values.reason.trim() ? { reason: 'Enter a reason.' } : {}),
    async () => {
      await onConfirm(form.values.reason.trim());
      onClose();
    },
  );
  return (
    <DialogForm
      title={title}
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel={confirmLabel}
      danger={danger}
    >
      <Muted>{message}</Muted>
      {reason ? (
        <TextAreaField label="Reason" required maxLength={reason} {...form.bind('reason')} />
      ) : null}
    </DialogForm>
  );
}

/** Runs an action straight away. Pair with `useAction` and show its error once per page. */
export function ActionButton({
  action,
  run,
  children,
  ...rest
}: {
  action: ReturnType<typeof useAction>;
  run: () => Promise<unknown>;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  'aria-label'?: string;
}) {
  return (
    <Button
      variant="secondary"
      {...rest}
      disabled={action.busy}
      onClick={() => void action.run(run)}
    >
      {children}
    </Button>
  );
}
