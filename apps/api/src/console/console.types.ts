import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { ZodType } from 'zod';

export const OWNER_PUBLIC_KEY = 'scaleos:console:public';
export const OWNER_REVERIFY_KEY = 'scaleos:console:reverify';
export const OWNER_INPUT_KEY = 'scaleos:console:input';

/** Route needs no owner session (enrollment, login, recovery, health). Everything else does. */
export const OwnerPublic = () => SetMetadata(OWNER_PUBLIC_KEY, true);

/** Risky action: the owner must have touched a security key within the re-verify window. */
export const RequireReverify = () => SetMetadata(OWNER_REVERIFY_KEY, true);

export interface OwnerInputSchemas {
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
}

/** Declares what a route accepts. Any part left out must be empty. */
export const OwnerInput = (schemas: OwnerInputSchemas) => SetMetadata(OWNER_INPUT_KEY, schemas);

export interface OwnerRequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export interface OwnerContext {
  ownerId: string;
  email: string;
  displayName: string;
  sessionId: string;
  csrfToken: string;
  reverifiedAt: Date | null;
  expiresAt: Date;
}

export interface ValidatedInput {
  params: unknown;
  query: unknown;
  body: unknown;
}

export type OwnerRequest = Request & {
  owner?: OwnerContext;
  ownerMeta?: OwnerRequestMeta;
  ownerInput?: ValidatedInput;
};

export const CurrentOwner = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<OwnerRequest>();
  return request.owner as OwnerContext;
});

export const OwnerMeta = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<OwnerRequest>();
  return request.ownerMeta ?? { ip: null, userAgent: null };
});

function validated(part: keyof ValidatedInput) {
  return createParamDecorator((_data: unknown, context: ExecutionContext) => {
    return context.switchToHttp().getRequest<OwnerRequest>().ownerInput?.[part];
  });
}

export const ValidBody = validated('body');
export const ValidParams = validated('params');
export const ValidQuery = validated('query');
