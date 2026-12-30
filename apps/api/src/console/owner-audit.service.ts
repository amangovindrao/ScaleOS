import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, openSync } from 'node:fs';
import { Inject, Injectable } from '@nestjs/common';
import type { TenantTransaction } from '@scaleos/database';
import { ServiceUnavailableError } from '@scaleos/shared';
import { getConsoleConfig } from './console-config';
import { ConsoleDatabase, lockFor } from './console-db';

export const GENESIS_HASH = '0'.repeat(64);

export interface OwnerAuditInput {
  ownerId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
}

interface ChainedEvent {
  id: string;
  ownerId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: unknown;
  createdAt: string;
}

/** Canonical JSON (keys in code-unit order, independent of locale) so the hash is stable. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(',')}}`;
}

export function chainHash(prevHash: string, event: ChainedEvent): string {
  return createHash('sha256').update(prevHash).update('\n').update(canonical(event)).digest('hex');
}

/** A UTF-8 round trip replaces lone surrogates. */
function wellFormed(value: string): string {
  return Buffer.from(value.replaceAll('\u0000', ''), 'utf8').toString('utf8');
}

/** Postgres jsonb refuses NUL characters and lone surrogates; dates become ISO strings. */
function normalizeDetails(details: Record<string, unknown> | null | undefined): unknown {
  if (!details) return null;
  return JSON.parse(
    JSON.stringify(details, (_key, value: unknown) =>
      typeof value === 'string' ? wellFormed(value) : value,
    ),
  );
}

function cleanText(value: string | null | undefined, max: number): string | null {
  return value ? wellFormed(value.slice(0, max)) : null;
}

function assertExportWritable(file: string): void {
  try {
    closeSync(openSync(file, 'a', 0o600));
  } catch {
    process.stderr.write(`${JSON.stringify({ kind: 'owner_audit_export_failed' })}\n`);
    throw new ServiceUnavailableError(
      'The audit export is unavailable, so the action was not saved.',
    );
  }
}

/**
 * Append-only, hash-chained log of every owner action. The table rejects UPDATE, DELETE and
 * TRUNCATE; each row's hash covers the previous hash, so a removed or edited row breaks the chain.
 * After commit each event is also written as one JSON line straight to the process output (the
 * Nest logger drops info lines) and, when configured, to CONSOLE_AUDIT_EXPORT_FILE, for shipping
 * to external write-once storage (see docs/OWNER_CONSOLE.md).
 */
@Injectable()
export class OwnerAuditService {
  private stream: NodeJS.WritableStream = process.stdout;

  constructor(@Inject(ConsoleDatabase) private readonly db: ConsoleDatabase) {}

  /** The CLI sends audit lines to stderr so stdout holds only the operator's output. */
  useStream(stream: NodeJS.WritableStream): void {
    this.stream = stream;
  }

  async record(input: OwnerAuditInput, tx?: TenantTransaction): Promise<string> {
    const exportFile = getConsoleConfig().auditExportFile;
    if (exportFile) assertExportWritable(exportFile);
    const write = async (t: TenantTransaction) => {
      await lockFor(t, 'owner_audit_events');
      const last = await t.ownerAuditEvent.findFirst({
        orderBy: { seq: 'desc' },
        select: { hash: true },
      });
      const prevHash = last?.hash ?? GENESIS_HASH;
      const createdAt = new Date();
      const event: ChainedEvent = {
        id: randomUUID(),
        ownerId: input.ownerId,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        details: normalizeDetails(input.details),
        createdAt: createdAt.toISOString(),
      };
      const hash = chainHash(prevHash, event);
      const row = await t.ownerAuditEvent.create({
        data: {
          id: event.id,
          ownerId: event.ownerId,
          action: event.action,
          targetType: event.targetType,
          targetId: event.targetId,
          details: (event.details ?? undefined) as never,
          ipAddress: cleanText(input.ip, 64),
          userAgent: cleanText(input.userAgent, 400),
          createdAt,
          prevHash,
          hash,
        },
        select: { seq: true },
      });
      // External copy without IP or user agent (personal data stays in the database).
      const line = `${JSON.stringify({ kind: 'owner_audit', seq: row.seq.toString(), ...event, prevHash, hash })}\n`;
      this.db.afterCommit(t, () => this.export(line, exportFile));
      return hash;
    };
    return tx ? write(tx) : this.db.run(write);
  }

  private export(line: string, file: string | null): void {
    this.stream.write(line);
    if (!file) return;
    try {
      appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
    } catch {
      process.stderr.write(`${JSON.stringify({ kind: 'owner_audit_export_failed' })}\n`);
    }
  }

  async list(query: { limit: number; before?: string; action?: string }) {
    const rows = await this.db.run((tx) =>
      tx.ownerAuditEvent.findMany({
        where: {
          ...(query.before ? { seq: { lt: BigInt(query.before) } } : {}),
          ...(query.action ? { action: { startsWith: query.action } } : {}),
        },
        orderBy: { seq: 'desc' },
        take: query.limit + 1,
        select: {
          seq: true,
          id: true,
          action: true,
          targetType: true,
          targetId: true,
          details: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          prevHash: true,
          hash: true,
        },
      }),
    );
    const page = rows.slice(0, query.limit).map((row) => ({ ...row, seq: row.seq.toString() }));
    return {
      items: page,
      nextBefore: rows.length > query.limit ? (page.at(-1)?.seq ?? null) : null,
    };
  }

  /** Recomputes the chain; returns the seq of the first broken row, or null if intact. */
  async verifyChain(): Promise<{
    ok: boolean;
    brokenAt: string | null;
    count: number;
    headHash: string;
  }> {
    return this.db.run(async (tx) => {
      let prev = GENESIS_HASH;
      let count = 0;
      let cursor = 0n;
      for (;;) {
        const rows = await tx.ownerAuditEvent.findMany({
          where: { seq: { gt: cursor } },
          orderBy: { seq: 'asc' },
          take: 1000,
          select: {
            seq: true,
            id: true,
            ownerId: true,
            action: true,
            targetType: true,
            targetId: true,
            details: true,
            createdAt: true,
            prevHash: true,
            hash: true,
          },
        });
        for (const row of rows) {
          count += 1;
          const expected = chainHash(prev, {
            id: row.id,
            ownerId: row.ownerId,
            action: row.action,
            targetType: row.targetType,
            targetId: row.targetId,
            details: row.details ?? null,
            createdAt: row.createdAt.toISOString(),
          });
          if (row.prevHash !== prev || row.hash !== expected) {
            return { ok: false, brokenAt: row.seq.toString(), count, headHash: prev };
          }
          prev = row.hash;
          cursor = row.seq;
        }
        if (rows.length < 1000) return { ok: true, brokenAt: null, count, headHash: prev };
      }
    });
  }
}
