import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppError } from '@scaleos/shared';

const VERSION = 'v1';

@Injectable()
export class CredentialCryptoService {
  private key(): Buffer | null {
    const raw = (process.env.APP_ENCRYPTION_KEY || process.env.INTEGRATION_ENCRYPTION_KEY || '').trim();
    if (!raw) return null;
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    const base64 = Buffer.from(raw, 'base64');
    if (base64.length === 32 && base64.toString('base64').replace(/=+$/, '') === raw.replace(/=+$/, '')) {
      return base64;
    }
    return createHash('sha256').update(raw, 'utf8').digest();
  }

  isConfigured(): boolean {
    return this.key() !== null;
  }

  private requireKey(): Buffer {
    const key = this.key();
    if (!key) {
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        503,
        'Credential encryption is not configured. Set APP_ENCRYPTION_KEY (32-byte base64, 64-char hex or a long passphrase) on the API server.',
      );
    }
    return key;
  }

  encryptString(plain: string): string {
    const key = this.requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join('.');
  }

  decryptString(payload: string): string {
    const key = this.requireKey();
    const parts = payload.split('.');
    if (parts.length !== 4 || parts[0] !== VERSION) {
      throw new AppError('INTERNAL_ERROR', 500, 'Stored credentials are corrupted');
    }
    const iv = Buffer.from(parts[1] ?? '', 'base64');
    const tag = Buffer.from(parts[2] ?? '', 'base64');
    const data = Buffer.from(parts[3] ?? '', 'base64');
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      throw new AppError('INTERNAL_ERROR', 500, 'Stored credentials could not be decrypted');
    }
  }

  encryptJson(value: Record<string, unknown>): string {
    return this.encryptString(JSON.stringify(value));
  }

  decryptJson(payload: string | null | undefined): Record<string, unknown> {
    if (!payload) return {};
    try {
      const parsed: unknown = JSON.parse(this.decryptString(payload));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('INTERNAL_ERROR', 500, 'Stored credentials are corrupted');
    }
  }
}
