import { Inject, Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { withTenant, type DatabaseClient } from '@scaleos/database';
import { ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import type { AuthContext } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { CredentialCryptoService } from '../integrations/credential-crypto';
import {
  MAIL_FOLDERS,
  assertPublicMailHost,
  categorizeMail,
  imapClient,
  mailLoginMessage,
  normalizeMailPassword,
} from './mail-connect';
import { readableMailBody } from './mail-body';
import { MAIL_PROVIDERS, providerById } from './mail-providers';

function textFromSource(source: Buffer | undefined) {
  return readableMailBody(source);
}

@Injectable()
export class MailboxService {
  private readonly crypto = new CredentialCryptoService();

  constructor(@Inject(DB_CLIENT) private readonly db: DatabaseClient) {}

  providers() {
    return { items: MAIL_PROVIDERS, folders: MAIL_FOLDERS.map(({ id, label }) => ({ id, label })) };
  }

  private scope(auth: AuthContext) {
    if (!auth.organizationId) throw new ForbiddenError('An active organization is required.');
    return { orgId: auth.organizationId, userId: auth.user.id };
  }

  listAccounts(auth: AuthContext) {
    const { orgId, userId } = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => ({
      items: await tx.mailAccount.findMany({
        where: { organizationId: orgId, userId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          provider: true,
          email: true,
          displayName: true,
          status: true,
          lastSyncAt: true,
          lastError: true,
        },
      }),
    }));
  }

  async connect(
    auth: AuthContext,
    input: {
      provider: string;
      email: string;
      password: string;
      username?: string;
      displayName?: string;
      imapHost?: string;
      imapPort?: number;
      smtpHost?: string;
      smtpPort?: number;
    },
  ) {
    if (!this.crypto.isConfigured()) {
      throw new ValidationError('Mail passwords cannot be stored until encryption is configured.');
    }
    const preset = providerById(input.provider);
    const imapHost = (input.imapHost || preset.imapHost).trim().toLowerCase();
    const smtpHost = (input.smtpHost || preset.smtpHost).trim().toLowerCase();
    if (!imapHost || !smtpHost) throw new ValidationError('Enter the IMAP and SMTP hosts.');
    await assertPublicMailHost(imapHost);
    await assertPublicMailHost(smtpHost);
    const password = normalizeMailPassword(preset.id, input.password);
    const account = {
      imapHost,
      imapPort: input.imapPort || preset.imapPort,
      smtpHost,
      smtpPort: input.smtpPort || preset.smtpPort,
      username: (input.username || input.email).trim(),
      password,
    };
    await this.probe(preset.id, account);
    const { orgId, userId } = this.scope(auth);
    const email = input.email.trim().toLowerCase();
    const saved = await withTenant(this.db, orgId, (tx) =>
      tx.mailAccount.upsert({
        where: {
          organizationId_userId_email: { organizationId: orgId, userId, email },
        },
        create: {
          organizationId: orgId,
          userId,
          provider: preset.id,
          email,
          displayName: input.displayName?.trim() || null,
          imapHost: account.imapHost,
          imapPort: account.imapPort,
          smtpHost: account.smtpHost,
          smtpPort: account.smtpPort,
          username: account.username,
          secretEncrypted: this.crypto.encryptString(password),
        },
        update: {
          provider: preset.id,
          displayName: input.displayName?.trim() || null,
          imapHost: account.imapHost,
          imapPort: account.imapPort,
          smtpHost: account.smtpHost,
          smtpPort: account.smtpPort,
          username: account.username,
          secretEncrypted: this.crypto.encryptString(password),
          status: 'connected',
          lastError: null,
        },
      }),
    );
    await this.sync(auth, saved.id, 'inbox');
    return { id: saved.id, email: saved.email };
  }

  async remove(auth: AuthContext, id: string) {
    const { orgId, userId } = this.scope(auth);
    const gone = await withTenant(this.db, orgId, (tx) =>
      tx.mailAccount.deleteMany({ where: { id, organizationId: orgId, userId } }),
    );
    if (gone.count === 0) throw new NotFoundError();
    return { deleted: true };
  }

  async sync(auth: AuthContext, id: string, folder = 'inbox') {
    const account = await this.account(auth, id);
    const password = this.crypto.decryptString(account.secretEncrypted);
    const client = imapClient({
      host: account.imapHost,
      port: account.imapPort,
      username: account.username,
      password,
    });
    try {
      await client.connect();
      const mailbox = await this.resolveFolder(client, folder);
      if (!mailbox) return { synced: true };
      const lock = await client.getMailboxLock(mailbox);
      try {
        const exists = client.mailbox && 'exists' in client.mailbox ? client.mailbox.exists : 0;
        const start = Math.max(1, exists - 49);
        if (exists > 0) {
          for await (const message of client.fetch(`${start}:${exists}`, {
            uid: true,
            envelope: true,
            flags: true,
            source: true,
          })) {
            const body = textFromSource(message.source);
            const subject = message.envelope?.subject?.slice(0, 500) || '(no subject)';
            const fromAddress = message.envelope?.from?.[0]?.address || 'unknown';
            const toAddress = (message.envelope?.to ?? [])
              .map((item) => item.address)
              .filter(Boolean)
              .join(', ')
              .slice(0, 1000);
            const receivedAt = message.envelope?.date ?? new Date();
            await withTenant(this.db, account.organizationId, (tx) =>
              tx.mailMessage.upsert({
                where: {
                  accountId_folder_uid: { accountId: account.id, folder, uid: message.uid },
                },
                create: {
                  organizationId: account.organizationId,
                  userId: account.userId,
                  accountId: account.id,
                  uid: message.uid,
                  folder,
                  fromAddress,
                  toAddress,
                  subject,
                  snippet: body.slice(0, 400),
                  bodyText: body,
                  seen: Boolean(message.flags?.has('\\Seen')),
                  starred: Boolean(message.flags?.has('\\Flagged')),
                  category: categorizeMail(fromAddress, subject),
                  receivedAt,
                },
                update: {
                  subject,
                  snippet: body.slice(0, 400),
                  bodyText: body,
                  seen: Boolean(message.flags?.has('\\Seen')),
                  starred: Boolean(message.flags?.has('\\Flagged')),
                  category: categorizeMail(fromAddress, subject),
                },
              }),
            );
          }
        }
      } finally {
        lock.release();
      }
      await withTenant(this.db, account.organizationId, (tx) =>
        tx.mailAccount.update({
          where: { id: account.id },
          data: { lastSyncAt: new Date(), lastError: null, status: 'connected' },
        }),
      );
      return { synced: true };
    } catch (error) {
      const message = mailLoginMessage(account.provider, error);
      await withTenant(this.db, account.organizationId, (tx) =>
        tx.mailAccount.update({
          where: { id: account.id },
          data: { lastError: message.slice(0, 400), status: 'error' },
        }),
      );
      throw new ValidationError(message);
    } finally {
      await client.logout().catch(() => undefined);
    }
  }

  async messages(
    auth: AuthContext,
    accountId: string,
    query: { search?: string; folder?: string; category?: string },
  ) {
    const folder = query.folder && query.folder !== 'starred' ? query.folder : 'inbox';
    await this.sync(auth, accountId, folder).catch(() => undefined);
    const { orgId, userId } = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => ({
      items: await tx.mailMessage.findMany({
        where: {
          organizationId: orgId,
          userId,
          accountId,
          ...(query.folder === 'starred' ? { starred: true } : { folder }),
          ...(query.category ? { category: query.category } : {}),
          ...(query.search
            ? {
                OR: [
                  { subject: { contains: query.search, mode: 'insensitive' } },
                  { fromAddress: { contains: query.search, mode: 'insensitive' } },
                  { snippet: { contains: query.search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: { receivedAt: 'desc' },
        take: 50,
        select: {
          id: true,
          fromAddress: true,
          subject: true,
          snippet: true,
          seen: true,
          starred: true,
          category: true,
          folder: true,
          receivedAt: true,
        },
      }).then((items) =>
        items.map((item) => ({
          ...item,
          snippet: readableMailBody(item.snippet).replace(/\s+/g, ' ').slice(0, 180),
        })),
      ),
    }));
  }

  async message(auth: AuthContext, id: string) {
    const { orgId, userId } = this.scope(auth);
    const row = await withTenant(this.db, orgId, (tx) =>
      tx.mailMessage.findFirst({ where: { id, organizationId: orgId, userId } }),
    );
    if (!row) throw new NotFoundError();
    const bodyText = readableMailBody(row.bodyText);
    const snippet = bodyText.replace(/\s+/g, ' ').slice(0, 400);
    await withTenant(this.db, orgId, (tx) =>
      tx.mailMessage.update({
        where: { id },
        data: { seen: true, bodyText, snippet },
      }),
    );
    return { ...row, bodyText, snippet, seen: true };
  }

  async send(
    auth: AuthContext,
    accountId: string,
    input: { to: string; subject: string; body: string },
  ) {
    const account = await this.account(auth, accountId);
    const password = this.crypto.decryptString(account.secretEncrypted);
    const transport = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort,
      secure: account.smtpPort === 465,
      requireTLS: account.smtpPort === 587,
      auth: { user: account.username, pass: password },
      tls: { servername: account.smtpHost, minVersion: 'TLSv1.2' },
    });
    try {
      await transport.sendMail({
        from: account.displayName ? `${account.displayName} <${account.email}>` : account.email,
        to: input.to,
        subject: input.subject,
        text: input.body,
      });
    } catch (error) {
      throw new ValidationError(mailLoginMessage(account.provider, error));
    }
    return { sent: true };
  }

  private async account(auth: AuthContext, id: string) {
    const { orgId, userId } = this.scope(auth);
    const row = await withTenant(this.db, orgId, (tx) =>
      tx.mailAccount.findFirst({ where: { id, organizationId: orgId, userId } }),
    );
    if (!row) throw new NotFoundError();
    return row;
  }

  private async probe(
    provider: string,
    account: { imapHost: string; imapPort: number; username: string; password: string },
  ) {
    const client = imapClient({
      host: account.imapHost,
      port: account.imapPort,
      username: account.username,
      password: account.password,
    });
    try {
      await client.connect();
    } catch (error) {
      throw new ValidationError(mailLoginMessage(provider, error));
    } finally {
      await client.logout().catch(() => undefined);
    }
  }

  private async resolveFolder(
    client: { list: () => Promise<Array<{ path: string; name?: string }>> },
    folder: string,
  ) {
    const wanted = MAIL_FOLDERS.find((item) => item.id === folder) ?? MAIL_FOLDERS[0];
    if (wanted.id === 'starred' || wanted.id === 'inbox') return 'INBOX';
    const boxes = await client.list();
    const paths = boxes.map((box) => box.path);
    return wanted.names.find((name) => paths.includes(name)) ?? null;
  }
}
