import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient } from '@scaleos/database';
import { ConflictError, NotFoundError, UnauthenticatedError } from '@scaleos/shared';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  type VerifiedAuthenticationResponse,
  type VerifiedRegistrationResponse,
} from '@simplewebauthn/server';
import { DB_CLIENT } from '../database/database.service';
import { AuthService, type SessionResult } from './auth.service';
import type { AuthContext, RequestMeta } from './auth.types';
import { getMfaConfig } from './mfa-config';
import { MfaSecurityService, invalidField } from './mfa-security.service';
import { MfaService } from './mfa.service';

const MAX_PASSKEYS = 10;
/** EdDSA, ES256, RS256. */
const ALGORITHMS = [-8, -7, -257];
const KNOWN_TRANSPORTS = new Set([
  'ble',
  'cable',
  'hybrid',
  'internal',
  'nfc',
  'smart-card',
  'usb',
]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PasskeyView {
  id: string;
  name: string;
  synced: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

function toView(row: {
  id: string;
  name: string;
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
}): PasskeyView {
  return {
    id: row.id,
    name: row.name,
    synced: row.backedUp,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
  };
}

/** Opaque, stable WebAuthn user handle (the 16 bytes of the user id, never the email). */
function userHandle(userId: string): Buffer {
  return Buffer.from(userId.replace(/-/g, ''), 'hex');
}

const loginFailed = () =>
  new UnauthenticatedError('That passkey could not be verified. Try again or use your password.');

@Injectable()
export class PasskeyService {
  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly security: MfaSecurityService,
  ) {}

  async list(auth: AuthContext): Promise<PasskeyView[]> {
    const rows = await this.database.userPasskey.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toView);
  }

  async registrationOptions(
    auth: AuthContext,
    input: { password: string; code?: string },
    meta: RequestMeta,
  ): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
    const userId = auth.user.id;
    await this.security.reauthenticate(userId, input.password, meta);
    const existing = await this.database.userPasskey.findMany({
      where: { userId },
      select: { credentialId: true, transports: true },
    });
    if (existing.length >= MAX_PASSKEYS) {
      throw new ConflictError(`You can have up to ${MAX_PASSKEYS} passkeys. Remove one first.`);
    }
    // A passkey signs in on its own, so adding one needs the second factor when MFA is on.
    await this.mfa.requireSecondFactorIfEnabled(userId, input.code, meta, 'passkey_register');

    const config = getMfaConfig();
    const displayName = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email;
    const options = await generateRegistrationOptions({
      rpName: config.rpName,
      rpID: config.rpId,
      userName: auth.user.email,
      userDisplayName: displayName,
      userID: new Uint8Array(userHandle(userId)),
      attestationType: 'none',
      supportedAlgorithmIDs: ALGORITHMS,
      excludeCredentials: existing.map((row) => ({
        id: row.credentialId,
        transports: row.transports,
      })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await this.database.webauthnChallenge.deleteMany({ where: { userId } });
    const challengeId = await this.saveChallenge({
      purpose: 'register',
      challenge: options.challenge,
      userId,
      sessionId: auth.sessionId,
    });
    return { challengeId, options };
  }

  async verifyRegistration(
    auth: AuthContext,
    input: { challengeId: string; name?: string; response: RegistrationResponseJSON },
    meta: RequestMeta,
  ): Promise<PasskeyView> {
    const userId = auth.user.id;
    const failed = () => invalidField('response', 'That passkey could not be added. Try again.');
    const challenge = await this.consumeChallenge({
      id: input.challengeId,
      purpose: 'register',
      userId,
      sessionId: auth.sessionId,
    });
    if (!challenge) throw failed();

    const config = getMfaConfig();
    let result: VerifiedRegistrationResponse;
    try {
      result = await verifyRegistrationResponse({
        response: input.response,
        expectedChallenge: challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        supportedAlgorithmIDs: ALGORITHMS,
      });
    } catch {
      throw failed();
    }
    if (!result.verified || !result.registrationInfo.userVerified) throw failed();
    const info = result.registrationInfo;

    const taken = await this.database.userPasskey.findUnique({
      where: { credentialId: info.credential.id },
      select: { id: true },
    });
    if (taken) throw new ConflictError('This passkey is already registered.');
    if ((await this.database.userPasskey.count({ where: { userId } })) >= MAX_PASSKEYS) {
      throw new ConflictError(`You can have up to ${MAX_PASSKEYS} passkeys. Remove one first.`);
    }
    let row;
    try {
      row = await this.database.userPasskey.create({
        data: {
          userId,
          credentialId: info.credential.id,
          publicKey: new Uint8Array(info.credential.publicKey),
          counter: BigInt(info.credential.counter),
          transports: (info.credential.transports ?? []).filter((t) => KNOWN_TRANSPORTS.has(t)),
          deviceType: info.credentialDeviceType,
          backedUp: info.credentialBackedUp,
          name: input.name?.replace(/\p{Cc}/gu, '').trim() || 'Passkey',
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictError('This passkey is already registered.');
      }
      throw error;
    }
    await this.security.record({
      action: 'auth.passkey.registered',
      userId,
      meta,
      resourceType: 'passkey',
      resourceId: row.id,
      metadata: { deviceType: info.credentialDeviceType },
    });
    return toView(row);
  }

  async remove(auth: AuthContext, id: string, password: string, meta: RequestMeta): Promise<void> {
    const userId = auth.user.id;
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Passkey not found.');
    const row = await this.database.userPasskey.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!row) throw new NotFoundError('Passkey not found.');
    await this.security.reauthenticate(userId, password, meta);
    const removed = await this.database.userPasskey.deleteMany({ where: { id, userId } });
    if (removed.count === 0) throw new NotFoundError('Passkey not found.');
    await this.security.record({
      action: 'auth.passkey.removed',
      userId,
      meta,
      resourceType: 'passkey',
      resourceId: id,
    });
  }

  /** No allow-list and no email: the authenticator offers its discoverable credentials. */
  async loginOptions(): Promise<{
    challengeId: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }> {
    const options = await generateAuthenticationOptions({
      rpID: getMfaConfig().rpId,
      userVerification: 'required',
      allowCredentials: [],
    });
    const challengeId = await this.saveChallenge({
      purpose: 'login',
      challenge: options.challenge,
    });
    return { challengeId, options };
  }

  async verifyLogin(
    input: { challengeId: string; response: AuthenticationResponseJSON },
    meta: RequestMeta,
  ): Promise<SessionResult> {
    const challenge = await this.consumeChallenge({ id: input.challengeId, purpose: 'login' });
    if (!challenge) throw loginFailed();
    const passkey = await this.database.userPasskey.findUnique({
      where: { credentialId: input.response.id },
    });
    if (!passkey) throw loginFailed();

    const fail = async (reason: string): Promise<never> => {
      await this.security.record({
        action: 'auth.passkey.login_failed',
        userId: passkey.userId,
        meta,
        resourceType: 'passkey',
        resourceId: passkey.id,
        metadata: { reason },
      });
      throw loginFailed();
    };

    const handle = input.response.response.userHandle;
    if (!handle || !Buffer.from(handle, 'base64url').equals(userHandle(passkey.userId))) {
      return fail('user_handle_mismatch');
    }
    const config = getMfaConfig();
    let result: VerifiedAuthenticationResponse | null;
    try {
      result = await verifyAuthenticationResponse({
        response: input.response,
        expectedChallenge: challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        credential: {
          id: passkey.credentialId,
          publicKey: new Uint8Array(passkey.publicKey),
          counter: Number(passkey.counter),
          transports: passkey.transports,
        },
      });
    } catch {
      result = null;
    }
    if (!result?.verified || !result.authenticationInfo.userVerified) {
      return fail('verification_failed');
    }
    const updated = await this.database.userPasskey.updateMany({
      where: { id: passkey.id, counter: passkey.counter },
      data: {
        counter: BigInt(result.authenticationInfo.newCounter),
        backedUp: result.authenticationInfo.credentialBackedUp,
        lastUsedAt: new Date(),
      },
    });
    if (updated.count !== 1) return fail('concurrent_use');

    // Possession of the authenticator plus user verification is itself multi-factor.
    return this.auth.completeLogin(passkey.userId, meta, 'passkey');
  }

  private async saveChallenge(data: {
    purpose: 'login' | 'register';
    challenge: string;
    userId?: string;
    sessionId?: string;
  }): Promise<string> {
    const now = Date.now();
    await this.database.webauthnChallenge.deleteMany({
      where: { expiresAt: { lt: new Date(now) } },
    });
    const row = await this.database.webauthnChallenge.create({
      data: { ...data, expiresAt: new Date(now + getMfaConfig().webauthnChallengeTtlMs) },
      select: { id: true },
    });
    return row.id;
  }

  /** Deletes the challenge before it is checked, so each one can be tried only once. */
  private async consumeChallenge(where: {
    id: string;
    purpose: 'login' | 'register';
    userId?: string;
    sessionId?: string;
  }): Promise<string | null> {
    const row = await this.database.webauthnChallenge.findFirst({
      where: { ...where, expiresAt: { gt: new Date() } },
    });
    if (!row) return null;
    const deleted = await this.database.webauthnChallenge.deleteMany({ where: { id: row.id } });
    return deleted.count === 1 ? row.challenge : null;
  }
}
