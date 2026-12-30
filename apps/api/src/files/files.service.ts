import { Inject, Injectable } from '@nestjs/common';
import {
  withTenant,
  type DatabaseClient,
  type FileObject,
  type Prisma,
  type TenantTransaction,
} from '@scaleos/database';
import { ForbiddenError, NotFoundError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { FeatureService } from '../features/feature.service';
import {
  assertStorageAvailable,
  newStorageKey,
  readStoredFile,
  removeStoredFile,
  storageUsedBytes,
  writeStoredFile,
} from './file-storage';
import { validateUpload, type UploadInput } from './upload-safety';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FileView {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string | null;
  uploadedBy: string | null;
  createdAt: string;
}

function toView(file: FileObject): FileView {
  return {
    id: file.id,
    fileName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: Number(file.sizeBytes),
    checksumSha256: file.checksumSha256,
    uploadedBy: file.uploadedBy,
    createdAt: file.createdAt.toISOString(),
  };
}

/**
 * These files are shared across the whole workspace. External collaborators hold
 * delivery.files.read for project files, which must not open this workspace-wide library.
 */
function requireWorkspace(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new ForbiddenError('An active organization is required for this action');
  }
  if (auth.memberType !== 'internal') throw new ForbiddenError();
  return auth.organizationId;
}

/** Only files created through this API; rows other modules own keep their own access rules. */
function visible(auth: AuthContext, organizationId: string): Prisma.FileObjectWhereInput {
  return {
    organizationId,
    status: 'ready',
    deletedAt: null,
    storageProvider: 'local',
    metadata: { path: ['source'], equals: 'files_api' },
    OR: [{ visibility: 'organization' }, { visibility: 'private', uploadedBy: auth.user.id }],
  };
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
  ) {}

  async upload(auth: AuthContext, meta: RequestMeta, input: UploadInput): Promise<FileView> {
    const organizationId = requireWorkspace(auth);
    const upload = await validateUpload(input);
    const objectKey = newStorageKey(organizationId);
    await writeStoredFile(objectKey, upload.content);
    try {
      const file = await withTenant(this.db, organizationId, async (tx) => {
        await assertStorageAvailable(this.features, tx, organizationId, upload.sizeBytes);
        const created = await tx.fileObject.create({
          data: {
            organizationId,
            uploadedBy: auth.user.id,
            storageProvider: 'local',
            objectKey,
            originalName: upload.fileName,
            mimeType: upload.mimeType,
            sizeBytes: BigInt(upload.sizeBytes),
            checksumSha256: upload.sha256,
            visibility: 'organization',
            status: 'ready',
            metadata: { source: 'files_api', scan: upload.scan },
          },
        });
        await this.record(tx, auth, meta, organizationId, 'files.uploaded', created);
        return created;
      });
      return toView(file);
    } catch (error) {
      await removeStoredFile(objectKey);
      throw error;
    }
  }

  async list(auth: AuthContext, query: { page: number; pageSize: number }) {
    const organizationId = requireWorkspace(auth);
    const where = visible(auth, organizationId);
    return withTenant(this.db, organizationId, async (tx) => {
      const rows = await tx.fileObject.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      const total = await tx.fileObject.count({ where });
      return {
        items: rows.map(toView),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        storageUsedBytes: await storageUsedBytes(tx, organizationId),
      };
    });
  }

  async download(
    auth: AuthContext,
    meta: RequestMeta,
    id: string,
  ): Promise<{ file: FileView; content: Buffer }> {
    const organizationId = requireWorkspace(auth);
    const file = await withTenant(this.db, organizationId, (tx) =>
      this.find(tx, auth, organizationId, id),
    );
    const content = await readStoredFile(file.objectKey);
    if (!content) throw new NotFoundError('File is missing from storage');
    await withTenant(this.db, organizationId, (tx) =>
      this.record(tx, auth, meta, organizationId, 'files.downloaded', file),
    );
    return { file: toView(file), content };
  }

  async remove(auth: AuthContext, meta: RequestMeta, id: string): Promise<{ deleted: true }> {
    const organizationId = requireWorkspace(auth);
    const file = await withTenant(this.db, organizationId, async (tx) => {
      const found = await this.find(tx, auth, organizationId, id);
      const updated = await tx.fileObject.updateMany({
        where: { id: found.id, organizationId, deletedAt: null },
        data: { status: 'deleted', deletedAt: new Date() },
      });
      if (updated.count === 0) throw new NotFoundError('File not found');
      await this.record(tx, auth, meta, organizationId, 'files.deleted', found);
      return found;
    });
    // The row stays as a tombstone; the bytes go now because no cleanup job exists yet.
    await removeStoredFile(file.objectKey);
    return { deleted: true };
  }

  private async find(
    tx: TenantTransaction,
    auth: AuthContext,
    organizationId: string,
    id: string,
  ): Promise<FileObject> {
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('File not found');
    const file = await tx.fileObject.findFirst({
      where: { AND: [{ id }, visible(auth, organizationId)] },
    });
    if (!file) throw new NotFoundError('File not found');
    return file;
  }

  /** File names can hold personal data, so the audit trail keeps only type and size. */
  private record(
    tx: TenantTransaction,
    auth: AuthContext,
    meta: RequestMeta,
    organizationId: string,
    action: string,
    file: FileObject,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId,
      actorType: 'user',
      actorUserId: auth.user.id,
      actorIp: meta.ip,
      actorUserAgent: meta.userAgent,
      requestId: meta.requestId,
      action,
      resourceType: 'file',
      resourceId: file.id,
      metadata: { mimeType: file.mimeType, sizeBytes: Number(file.sizeBytes) },
    });
  }
}
