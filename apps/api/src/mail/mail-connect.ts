import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ImapFlow } from 'imapflow';
import { ValidationError } from '@scaleos/shared';

const PRIVATE_V4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

function isPrivateAddress(address: string) {
  if (address === '::1' || address.startsWith('fc') || address.startsWith('fd') || address.startsWith('fe80')) {
    return true;
  }
  return PRIVATE_V4.some((pattern) => pattern.test(address));
}

export async function assertPublicMailHost(host: string) {
  const clean = host.trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(clean) || clean.includes('..') || clean.startsWith('.') || clean.endsWith('.')) {
    throw new ValidationError('Enter a valid mail server host.');
  }
  if (clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    throw new ValidationError('That mail server host is not allowed.');
  }
  const addresses = isIP(clean)
    ? [{ address: clean }]
    : await lookup(clean, { all: true }).catch(() => {
        throw new ValidationError('That mail server host could not be found.');
      });
  if (addresses.some((item) => isPrivateAddress(item.address))) {
    throw new ValidationError('That mail server host is not allowed.');
  }
}

export function normalizeMailPassword(provider: string, password: string) {
  const trimmed = password.replace(/^\s+|\s+$/g, '');
  if (provider === 'gmail' || provider === 'yahoo') return trimmed.replace(/\s+/g, '');
  return trimmed;
}

export function mailLoginMessage(provider: string, error: unknown) {
  const err = error as {
    authenticationFailed?: boolean;
    serverResponseCode?: string;
    code?: string;
    message?: string;
  };
  const authFailed =
    err.authenticationFailed ||
    err.serverResponseCode === 'AUTHENTICATIONFAILED' ||
    /invalid credentials|authentication failed|login failed/i.test(err.message ?? '');
  if (authFailed) {
    if (provider === 'gmail') {
      return 'Gmail rejected this login. Turn on IMAP in Gmail settings and use a 16-character Google app password, not your normal Google password.';
    }
    if (provider === 'outlook') {
      return 'Microsoft rejected this login. Enable IMAP for the mailbox and use an app password if your account requires one.';
    }
    if (provider === 'yahoo') {
      return 'Yahoo rejected this login. Use a Yahoo app password.';
    }
    return 'The mail provider rejected the email, username or password.';
  }
  if (err.code === 'ETIMEOUT' || err.code === 'ETIMEDOUT' || /timeout/i.test(err.message ?? '')) {
    return 'The mail server did not respond in time. Check the provider and try again.';
  }
  if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
    return 'Could not reach that mail server. Check the provider hosts.';
  }
  return 'Could not sign in to that mailbox. Check the email, password and provider settings.';
}

export function imapClient(input: {
  host: string;
  port: number;
  username: string;
  password: string;
}) {
  return new ImapFlow({
    host: input.host,
    port: input.port,
    secure: input.port === 993,
    auth: { user: input.username, pass: input.password },
    logger: false,
    tls: { servername: input.host, minVersion: 'TLSv1.2' },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

export function categorizeMail(fromAddress: string, subject: string) {
  const text = `${fromAddress} ${subject}`.toLowerCase();
  if (/unsubscribe|newsletter|promo|offer|sale|deal|discount/.test(text)) return 'promotions';
  if (/facebook|linkedin|twitter|instagram|notification@|noreply@social/.test(text)) return 'social';
  if (/receipt|invoice|order|shipping|statement|alert|verify|security/.test(text)) return 'updates';
  return 'primary';
}

export const MAIL_FOLDERS = [
  { id: 'inbox', label: 'Inbox', names: ['INBOX'] },
  { id: 'starred', label: 'Starred', names: [] },
  { id: 'sent', label: 'Sent', names: ['Sent', 'Sent Mail', 'Sent Items', '[Gmail]/Sent Mail'] },
  { id: 'drafts', label: 'Drafts', names: ['Drafts', '[Gmail]/Drafts'] },
  { id: 'spam', label: 'Spam', names: ['Spam', 'Junk', 'Junk Email', '[Gmail]/Spam'] },
  { id: 'trash', label: 'Trash', names: ['Trash', 'Deleted', 'Deleted Items', '[Gmail]/Trash'] },
] as const;
