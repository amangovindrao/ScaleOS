import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ForbiddenError } from '@scaleon/shared';
import { REQUIRED_FEATURES_KEY, type AuthenticatedRequest } from '../auth/auth.types';
import { FeatureService } from './feature.service';

/** Runs after AuthGuard. Refuses the request when a required feature is off for the workspace. */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly features: FeatureService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required =
      this.reflector.getAllAndOverride<string[]>(REQUIRED_FEATURES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    if (required.length === 0) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const organizationId = request.auth?.organizationId;
    if (!organizationId)
      throw new ForbiddenError('An active organization is required for this action');
    await this.features.assertEnabled(organizationId, required);
    return true;
  }
}
