import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { z, type ZodType } from 'zod';
import { AppError, ForbiddenError, RateLimitedError, UnauthenticatedError } from '@scaleos/shared';
import { safeEqualText } from '../auth/crypto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { getConsoleConfig, isIpAllowed, normalizeIp } from './console-config';
import {
  OWNER_INPUT_KEY,
  OWNER_PUBLIC_KEY,
  OWNER_REVERIFY_KEY,
  type OwnerInputSchemas,
  type OwnerRequest,
} from './console.types';
import { OwnerAuthService } from './owner-auth.service';

const SAFE_METHODS = new Set(['GET', 'HEAD']);
const WINDOW_MS = 60_000;
const MAX_BUCKETS = 10_000;
const NOTHING = z.strictObject({});
/** 32 random bytes in base64url. */
const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function clientIp(request: Request): string | null {
  const ip = request.ip ?? request.socket.remoteAddress;
  return ip ? normalizeIp(ip) : null;
}

/** Returns the session token only when exactly one well-formed cookie of that name is present. */
export function readSessionCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  const values: string[] = [];
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name)
      values.push(part.slice(index + 1).trim());
  }
  const [value] = values;
  return values.length === 1 && value && SESSION_TOKEN.test(value) ? value : null;
}

function validate(schema: ZodType | undefined, value: unknown): unknown {
  return new ZodValidationPipe(schema ?? NOTHING).transform(value ?? {});
}

/**
 * Deny by default. Every route needs a live owner session unless it is marked @OwnerPublic().
 * State-changing requests must come from the console origin and carry the session's CSRF token.
 */
@Injectable()
export class ConsoleGuard implements CanActivate {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(OwnerAuthService) private readonly auth: OwnerAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') throw new ForbiddenError();
    const request = context.switchToHttp().getRequest<OwnerRequest>();
    const handler = context.getHandler();
    const targets = [handler, context.getClass()];
    const config = getConsoleConfig();
    const ip = clientIp(request);
    const changesState = !SAFE_METHODS.has(request.method.toUpperCase());

    if (!isIpAllowed(ip, config.ipAllowlist)) throw new ForbiddenError();
    request.ownerMeta = { ip, userAgent: request.header('user-agent')?.slice(0, 400) ?? null };

    // Only the handler itself can opt out; a controller-wide marker is ignored.
    const isPublic = this.reflector.get<boolean | undefined>(OWNER_PUBLIC_KEY, handler) === true;
    if (isPublic) this.throttle(`public:${handler.name}:${ip}`, config.publicRateLimit);
    else this.throttle(`owner:${ip}`, config.rateLimit);

    const origin = request.header('origin');
    const site = request.header('sec-fetch-site');
    if (
      changesState
        ? origin !== config.webOrigin
        : origin !== undefined && origin !== config.webOrigin
    ) {
      throw new ForbiddenError('This request did not come from the Owner Console.');
    }
    if (site === 'cross-site' || site === 'same-site') {
      throw new ForbiddenError('This request did not come from the Owner Console.');
    }

    if (!isPublic) {
      const token = readSessionCookie(request.headers.cookie, config.cookieName);
      const owner = token ? await this.auth.resolveSession(token) : null;
      if (!owner) throw new UnauthenticatedError();
      if (changesState) {
        const sent = request.header('x-csrf-token') ?? '';
        if (!sent || !safeEqualText(sent, owner.csrfToken)) {
          throw new ForbiddenError(
            'Your session security token is missing or out of date. Reload the page and try again.',
          );
        }
      }
      request.owner = owner;
    }

    const schemas = this.reflector.get<OwnerInputSchemas | undefined>(OWNER_INPUT_KEY, handler);
    request.ownerInput = {
      params: validate(schemas?.params, { ...request.params }),
      query: validate(schemas?.query, { ...request.query }),
      body: validate(schemas?.body, request.body as unknown),
    };

    const risky = this.reflector.getAllAndOverride<boolean | undefined>(
      OWNER_REVERIFY_KEY,
      targets,
    );
    if (risky && (!request.owner || !this.auth.isReverified(request.owner))) {
      throw new AppError('REVERIFY_REQUIRED', 403, 'Confirm this action with your security key.');
    }
    return true;
  }

  private throttle(key: string, limit: number): void {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (this.buckets.size >= MAX_BUCKETS) {
        for (const [name, entry] of this.buckets) {
          if (entry.resetAt <= now) this.buckets.delete(name);
        }
        if (this.buckets.size >= MAX_BUCKETS) throw new RateLimitedError(60);
      }
      bucket = { count: 0, resetAt: now + WINDOW_MS };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > limit) {
      throw new RateLimitedError(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)));
    }
  }
}
