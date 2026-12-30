import { Inject, Injectable } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { withPlatformAccess, type DatabaseClient, type TenantTransaction } from '@scaleos/database';
import { NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import { getAuthConfig } from '../auth/auth-config';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import { inspectUpload, scanForMalware } from '../files/upload-safety';

const AVATAR_TYPES: Record<string, { ext: string; signature: number[] }> = {
  'image/png': { ext: 'png', signature: [0x89, 0x50, 0x4e, 0x47] },
  'image/jpeg': { ext: 'jpg', signature: [0xff, 0xd8, 0xff] },
  'image/webp': { ext: 'webp', signature: [0x52, 0x49, 0x46, 0x46] },
};
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export interface UpdateProfileInput {
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  jobTitle?: string | null;
  timezone?: string;
  locale?: string;
  preferences?: Record<string, unknown>;
}

export interface ProfileView {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  jobTitle: string | null;
  timezone: string;
  locale: string;
  avatarUrl: string | null;
  preferences: Record<string, unknown>;
  status: string;
}

function readPreferences(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
  ) {}

  private async loadProfile(tx: TenantTransaction, userId: string): Promise<ProfileView> {
    const user = await tx.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { profile: true },
    });
    if (!user) throw new NotFoundError('User not found');
    const preferences = readPreferences(user.profile?.preferences);
    return {
      userId: user.id,
      email: user.email,
      firstName: user.profile?.firstName ?? '',
      lastName: user.profile?.lastName ?? '',
      phone: user.profile?.phone ?? null,
      jobTitle: user.profile?.jobTitle ?? null,
      timezone: user.profile?.timezone ?? 'Asia/Kolkata',
      locale: user.profile?.locale ?? 'en-IN',
      avatarUrl: typeof preferences.avatarUrl === 'string' ? preferences.avatarUrl : null,
      preferences,
      status: user.status,
    };
  }

  async getProfile(auth: AuthContext): Promise<ProfileView> {
    return withPlatformAccess(this.platform, async (tx) => this.loadProfile(tx, auth.user.id));
  }

  async updateProfile(auth: AuthContext, input: UpdateProfileInput, meta: RequestMeta): Promise<{ profile: ProfileView }> {
    return withPlatformAccess(this.platform, async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: auth.user.id, deletedAt: null },
        include: { profile: true },
      });
      if (!user) throw new NotFoundError('User not found');
      const existingPreferences = readPreferences(user.profile?.preferences);
      const nextPreferences = input.preferences
        ? { ...existingPreferences, ...input.preferences }
        : existingPreferences;
      if (user.profile) {
        await tx.userProfile.update({
          where: { userId: user.id },
          data: {
            ...(input.firstName !== undefined ? { firstName: input.firstName.trim() } : {}),
            ...(input.lastName !== undefined ? { lastName: input.lastName.trim() } : {}),
            ...(input.phone !== undefined ? { phone: input.phone?.trim() || null } : {}),
            ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle?.trim() || null } : {}),
            ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
            ...(input.locale !== undefined ? { locale: input.locale } : {}),
            ...(input.preferences !== undefined ? { preferences: nextPreferences as never } : {}),
          },
        });
      } else {
        await tx.userProfile.create({
          data: {
            userId: user.id,
            firstName: (input.firstName ?? '').trim(),
            lastName: (input.lastName ?? '').trim(),
            phone: input.phone?.trim() || null,
            jobTitle: input.jobTitle?.trim() || null,
            timezone: input.timezone ?? 'Asia/Kolkata',
            locale: input.locale ?? 'en-IN',
            preferences: nextPreferences as never,
          },
        });
      }
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'user.profile.updated',
        resourceType: 'user',
        resourceId: auth.user.id,
        metadata: { fields: Object.keys(input) },
      });
      return { profile: await this.loadProfile(tx, auth.user.id) };
    });
  }

  private avatarDir(): string {
    return resolve(getAuthConfig().uploadDir, 'avatars');
  }

  private avatarPath(userId: string): string {
    return join(this.avatarDir(), `${userId}.png`);
  }

  async saveAvatar(auth: AuthContext, dataUrl: string, meta: RequestMeta): Promise<{ profile: ProfileView }> {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      throw new ValidationError('Unsupported image format', [
        { path: 'dataUrl', message: 'Upload a PNG, JPEG or WebP image' },
      ]);
    }
    const mimeType = match[1] ?? '';
    const encoded = match[2] ?? '';
    const type = AVATAR_TYPES[mimeType];
    if (!type) {
      throw new ValidationError('Unsupported image format', [
        { path: 'dataUrl', message: 'Upload a PNG, JPEG or WebP image' },
      ]);
    }
    const buffer = Buffer.from(encoded, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
      throw new ValidationError('Image is too large', [
        { path: 'dataUrl', message: 'Avatars must be 2 MB or smaller' },
      ]);
    }
    if (!type.signature.every((byte, index) => buffer[index] === byte)) {
      throw new ValidationError('Image content does not match its declared type', [
        { path: 'dataUrl', message: 'Upload a valid PNG, JPEG or WebP image' },
      ]);
    }
    // Full signature, embedded markup and malware checks from the shared validator.
    try {
      inspectUpload(
        { fileName: `avatar.${type.ext}`, mimeType, content: buffer },
        { maxBytes: MAX_AVATAR_BYTES, allowedTypes: Object.keys(AVATAR_TYPES) },
      );
      await scanForMalware(buffer);
    } catch (error) {
      if (error instanceof ValidationError) {
        throw new ValidationError(error.message, [{ path: 'dataUrl', message: error.message }]);
      }
      throw error;
    }
    await mkdir(this.avatarDir(), { recursive: true });
    // Remove any previous file with a different extension for this user.
    for (const other of Object.values(AVATAR_TYPES)) {
      await rm(join(this.avatarDir(), `${auth.user.id}.${other.ext}`), { force: true });
    }
    await writeFile(join(this.avatarDir(), `${auth.user.id}.${type.ext}`), buffer);
    const version = Date.now().toString(36);
    return withPlatformAccess(this.platform, async (tx) => {
      const profile = await tx.userProfile.findUnique({ where: { userId: auth.user.id } });
      const preferences = { ...readPreferences(profile?.preferences), avatarUrl: `/api/v1/users/me/avatar?v=${version}`, avatarExt: type.ext };
      if (profile) {
        await tx.userProfile.update({ where: { userId: auth.user.id }, data: { preferences: preferences as never } });
      } else {
        await tx.userProfile.create({ data: { userId: auth.user.id, firstName: '', lastName: '', preferences: preferences as never } });
      }
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'user.avatar.updated',
        resourceType: 'user',
        resourceId: auth.user.id,
      });
      return { profile: await this.loadProfile(tx, auth.user.id) };
    });
  }

  async readAvatar(auth: AuthContext): Promise<{ buffer: Buffer; contentType: string }> {
    return withPlatformAccess(this.platform, async (tx) => {
      const profile = await tx.userProfile.findUnique({ where: { userId: auth.user.id } });
      const preferences = readPreferences(profile?.preferences);
      const ext = typeof preferences.avatarExt === 'string' ? preferences.avatarExt : null;
      if (!ext) throw new NotFoundError('No profile photo has been uploaded');
      const allowed = Object.values(AVATAR_TYPES).find((type) => type.ext === ext);
      if (!allowed) throw new NotFoundError('No profile photo has been uploaded');
      try {
        const buffer = await readFile(join(this.avatarDir(), `${auth.user.id}.${allowed.ext}`));
        const contentType = Object.entries(AVATAR_TYPES).find(([, value]) => value.ext === allowed.ext)?.[0] ?? 'application/octet-stream';
        return { buffer, contentType };
      } catch {
        throw new NotFoundError('No profile photo has been uploaded');
      }
    });
  }

  async removeAvatar(auth: AuthContext, meta: RequestMeta): Promise<{ profile: ProfileView }> {
    for (const type of Object.values(AVATAR_TYPES)) {
      await rm(join(this.avatarDir(), `${auth.user.id}.${type.ext}`), { force: true });
    }
    return withPlatformAccess(this.platform, async (tx) => {
      const profile = await tx.userProfile.findUnique({ where: { userId: auth.user.id } });
      if (profile) {
        const preferences = readPreferences(profile.preferences);
        delete preferences.avatarUrl;
        delete preferences.avatarExt;
        await tx.userProfile.update({ where: { userId: auth.user.id }, data: { preferences: preferences as never } });
      }
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'user.avatar.removed',
        resourceType: 'user',
        resourceId: auth.user.id,
      });
      return { profile: await this.loadProfile(tx, auth.user.id) };
    });
  }
}
