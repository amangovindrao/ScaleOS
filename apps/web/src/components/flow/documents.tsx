'use client';

import { useId, useRef, useState } from 'react';
import { Alert, Button } from '@scaleos/ui';
import { humanize, post } from '@/lib/flow';
import type { DocVersion, IssuedLink, Signature } from '@/lib/flow-types';
import { formatShortDate } from '@/lib/format';
import { isEmail } from '@/lib/onboarding';
import { Icon } from '../icons';
import { formatDateTime, inputClass } from '../ui';
import { useAccess } from './access';
import {
  CheckField,
  Dialog,
  DialogForm,
  Facts,
  Muted,
  Opener,
  Panel,
  Row,
  Rows,
  TextField,
  joined,
  useForm,
  type Errors,
} from './kit';

interface Sent<T> {
  link: IssuedLink;
  result: T;
}

/** Sends a document and then shows its one-time link. */
export function SendAction<T extends { link: IssuedLink }>({
  path,
  noun,
  email,
  resend,
  small,
  ariaLabel,
  onSent,
}: {
  path: string;
  noun: string;
  email?: string | null;
  resend?: boolean;
  small?: boolean;
  ariaLabel?: string;
  onSent: (result: T) => void;
}) {
  return (
    <Opener
      label={resend ? 'Send again' : `Send ${noun}`}
      ariaLabel={ariaLabel}
      icon="send"
      variant={resend || small ? 'secondary' : 'primary'}
      small={small}
    >
      {(close) => (
        <SendFlow<T>
          path={path}
          noun={noun}
          email={email}
          resend={resend}
          onSent={onSent}
          onClose={close}
        />
      )}
    </Opener>
  );
}

function SendFlow<T extends { link: IssuedLink }>({
  path,
  noun,
  email,
  resend,
  onSent,
  onClose,
}: {
  path: string;
  noun: string;
  email?: string | null;
  resend?: boolean;
  onSent: (result: T) => void;
  onClose: () => void;
}) {
  const form = useForm({ email: email ?? '', days: '14' });
  const [sendEmail, setSendEmail] = useState(true);
  const [sent, setSent] = useState<Sent<T> | null>(null);

  if (sent) {
    return (
      <LinkDialog
        link={sent.link}
        onClose={() => {
          onClose();
          onSent(sent.result);
        }}
      />
    );
  }

  const onSubmit = form.submit(
    () => {
      const errors: Errors = {};
      if (form.values.email.trim() && !isEmail(form.values.email))
        errors.email = 'Enter a full email address.';
      const days = Number(form.values.days);
      if (!/^\d{1,2}$/.test(form.values.days) || days < 1 || days > 90)
        errors.days = 'Enter 1 to 90 days.';
      return errors;
    },
    async () => {
      const result = await post<T>(path, {
        ...(form.values.email.trim() ? { email: form.values.email.trim() } : {}),
        expiresInDays: Number(form.values.days),
        sendEmail,
      });
      setSent({ link: result.link, result });
    },
  );

  return (
    <DialogForm
      title={`Send ${noun}`}
      onClose={onClose}
      onSubmit={onSubmit}
      error={form.formError}
      busy={form.busy}
      submitLabel="Create link and send"
    >
      <Muted>
        Your client gets a private link. They don’t need an account.
        {resend ? ' Any earlier link for this document will stop working.' : ''}
      </Muted>
      <TextField
        label="Recipient email"
        type="email"
        maxLength={320}
        hint={email ? undefined : 'Leave blank to use the client’s email address.'}
        {...form.bind('email')}
      />
      <TextField
        label="Link works for (days)"
        inputMode="numeric"
        maxLength={2}
        {...form.bind('days')}
      />
      <CheckField
        label="Also email the link to the recipient"
        checked={sendEmail}
        onChange={(event) => setSendEmail(event.target.checked)}
      />
    </DialogForm>
  );
}

function LinkDialog({ link, onClose }: { link: IssuedLink; onClose: () => void }) {
  const { locale } = useAccess();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied('yes');
    } catch {
      input.current?.select();
      setCopied('no');
    }
  };

  return (
    <Dialog title="Your link is ready" onClose={onClose}>
      <Alert variant="warning" title="Copy this link now">
        For security it is shown only once. If you lose it, send the document again to get a new
        one.
      </Alert>
      <div className="space-y-1.5">
        <label htmlFor={id} className="block text-sm font-semibold text-text">
          Client link
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            ref={input}
            id={id}
            readOnly
            value={link.url}
            onFocus={(event) => event.target.select()}
            className={`${inputClass} min-w-0 font-mono sm:flex-1`}
          />
          <Button onClick={() => void copy()}>
            <Icon name={copied === 'yes' ? 'check' : 'copy'} className="h-4 w-4" />
            {copied === 'yes' ? 'Copied' : 'Copy link'}
          </Button>
        </div>
        <p role="status" className="text-xs text-text-muted">
          {copied === 'yes' ? 'Link copied to your clipboard.' : null}
          {copied === 'no'
            ? 'Your browser blocked copying. The link is selected, so copy it yourself.'
            : null}
        </p>
      </div>
      <Muted>
        {link.emailQueued
          ? `We’re emailing it to ${link.recipientEmail}.`
          : `No email was sent. Share the link with ${link.recipientEmail} yourself.`}{' '}
        It works until {formatShortDate(link.expiresAt, locale)}.
      </Muted>
      <div className="flex justify-end border-t border-border pt-4">
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}

export function Hash({ value }: { value: string }) {
  return <span className="break-all font-mono text-xs">{value}</span>;
}

export function SignaturesPanel({ signatures }: { signatures: Signature[] }) {
  if (signatures.length === 0) return null;
  return (
    <Panel title="Signature evidence">
      {signatures.map((signature) => (
        <Facts
          key={signature.id}
          items={[
            ['Signed by', signature.signerName],
            ['Verified email', signature.signerEmail],
            ['Signed at', formatDateTime(signature.signedAt)],
            ['Version', String(signature.documentVersion)],
            [
              'Method',
              signature.method === 'click_otp'
                ? 'Typed name and emailed code'
                : humanize(signature.method),
            ],
            ['IP address', signature.ipAddress ?? 'Not recorded'],
            ['Document fingerprint (SHA-256)', <Hash key="h" value={signature.documentHash} />],
          ]}
        />
      ))}
    </Panel>
  );
}

export function VersionsPanel({ versions }: { versions: DocVersion[] }) {
  if (versions.length === 0) return null;
  return (
    <Panel title="Versions" flush>
      <Rows label="Versions">
        {versions.map((version) => (
          <Row
            key={version.version}
            title={`Version ${version.version}`}
            meta={joined(formatDateTime(version.createdAt), version.changeSummary)}
          />
        ))}
      </Rows>
    </Panel>
  );
}
