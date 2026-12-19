# ADR-011: File storage behind an S3-compatible adapter with a local filesystem driver for development

- **Status:** Accepted (driver contract and local driver scheduled in P1/P2; metadata tables in this setup)
- **Date:** 2026-12-20

## Context

ScaleOn OS stores avatars, project assets, client uploads, receipts, generated PDFs and optional voice audio. Files must be tenant-scoped, never publicly listed, validated (type/size/malware), quota-limited (M35), and the platform must run locally with zero paid services while deploying to any object storage.

## Options

| Option | Local dev | Production | Licensing / lock-in |
| --- | --- | --- | --- |
| **A. Storage adapter interface**: `local` filesystem driver (dev/self-host small) + `s3` driver (AWS SDK v3 or any S3-compatible: AWS S3, Cloudflare R2, Backblaze B2, MinIO) | Zero setup — files under local data dir | Any S3-compatible | Driver is thin; no vendor lock-in; MinIO is AGPL-3.0 (separate process, acceptable if used; prefer R2/B2/AWS or local driver) |
| B. Store binaries in PostgreSQL (bytea / large objects) | Simple | DB bloat, backup size, streaming pain | Rejected for general files |
| C. Direct filesystem paths | Simple | Doesn't scale horizontally, no signed URLs | Rejected for production |

## Decision

Choose **A**:

- `files` table stores metadata: `organization_id`, `uploaded_by`, `storage_provider` (`local` | `s3`), `bucket`, `object_key` (tenant-prefixed `org/<orgId>/<yyyy>/<mm>/<uuid>`), `original_name`, `mime_type`, `size_bytes`, `checksum_sha256`, `visibility` (`private` | `organization` | `client_portal`), `status` (`pending` | `ready` | `quarantined` | `deleted`), `metadata` jsonb.
- **Upload flow:** client requests upload → API validates declared size/type against entitlements quota → returns short-lived signed upload URL / local multipart target → client uploads → API `complete` verifies size + magic bytes + checksum → row becomes `ready`; async inspection job may quarantine.
- **Download flow:** API authorizes file access (tenant + entity/portal rules) → returns short-lived signed URL (or streams through API for local driver).
- **Never** trust client-supplied `mime_type`, file name path traversal or object key; sanitise names; store original name as metadata only.
- Deletion is soft (`status = deleted`) then hard-cleaned by a storage lifecycle job after retention.
- Keys and buckets are configuration (`STORAGE_DRIVER`, `STORAGE_LOCAL_PATH`, `STORAGE_S3_*`); secrets from env only.

## Consequences

- Local development needs no Docker or cloud storage.
- Signed URLs and object keys are tenant-scoped; a leaked URL expires in minutes.
- Malware scanning (ClamAV container or external scanner) plugs into the inspection job later; until then only allowed MIME allowlist + size caps + magic-byte checks are required for uploads and `quarantined` exists for future use.
