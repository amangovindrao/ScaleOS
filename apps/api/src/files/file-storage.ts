import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { TenantTransaction } from '@scaleos/database';
import { LIMITS } from '@scaleos/types';
import { getAuthConfig } from '../auth/auth-config';
import type { FeatureService } from '../features/feature.service';

const MB = 1024 * 1024;

export function uploadRoot(): string {
  return resolve(getAuthConfig().uploadDir);
}

/** Random, tenant-prefixed key. Nothing from the client's file name reaches the path. */
export function newStorageKey(organizationId: string, now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `org/${organizationId}/${year}/${month}/${randomBytes(24).toString('hex')}`;
}

/** Resolves a stored key, or null when it would leave the storage root. */
export function resolveStoragePath(root: string, key: string): string | null {
  if (!key || key.includes('\0') || isAbsolute(key)) return null;
  const base = resolve(root);
  const target = resolve(base, key);
  const inside = relative(base, target);
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return null;
  }
  return target;
}

function requirePath(key: string): string {
  const target = resolveStoragePath(uploadRoot(), key);
  if (!target) throw new Error('Invalid storage key');
  return target;
}

export async function writeStoredFile(key: string, content: Buffer): Promise<void> {
  const target = requirePath(key);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await writeFile(target, content, { flag: 'wx', mode: 0o600 });
}

export async function readStoredFile(key: string): Promise<Buffer | null> {
  const target = resolveStoragePath(uploadRoot(), key);
  return target ? readFile(target).catch(() => null) : null;
}

export async function removeStoredFile(key: string): Promise<void> {
  const target = resolveStoragePath(uploadRoot(), key);
  if (target) await rm(target, { force: true }).catch(() => undefined);
}

/** Bytes used by a workspace: stored files plus lead attachments. */
export async function storageUsedBytes(
  tx: TenantTransaction,
  organizationId: string,
): Promise<number> {
  const files = await tx.fileObject.aggregate({
    where: { organizationId, deletedAt: null, status: { not: 'deleted' } },
    _sum: { sizeBytes: true },
  });
  const attachments = await tx.leadAttachment.aggregate({
    where: { organizationId },
    _sum: { sizeBytes: true },
  });
  return Number(files._sum.sizeBytes ?? 0n) + (attachments._sum.sizeBytes ?? 0);
}

/** Enforces limit.storage_mb across files and lead attachments together. */
export async function assertStorageAvailable(
  features: FeatureService,
  tx: TenantTransaction,
  organizationId: string,
  addingBytes: number,
): Promise<void> {
  const used = await storageUsedBytes(tx, organizationId);
  await features.assertWithinLimit(organizationId, LIMITS.storageMb, used / MB, addingBytes / MB);
}
