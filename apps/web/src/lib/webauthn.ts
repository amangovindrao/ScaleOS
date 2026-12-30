import { api } from './api';

/** Native WebAuthn bridge between the API's base64url JSON and navigator.credentials. */

interface DescriptorJson {
  id: string;
  type: 'public-key';
  transports?: string[];
}

export interface CreationOptionsJson {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: Array<{ type: 'public-key'; alg: number }>;
  timeout?: number;
  excludeCredentials?: DescriptorJson[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
}

export interface RequestOptionsJson {
  challenge: string;
  rpId?: string;
  timeout?: number;
  allowCredentials?: DescriptorJson[];
  userVerification?: UserVerificationRequirement;
}

interface Ceremony<T> {
  challengeId: string;
  options: T;
}

/** The person closed or timed out the browser prompt. */
export class PasskeyCancelledError extends Error {
  constructor() {
    super('The passkey prompt was closed or timed out. Try again.');
    this.name = 'PasskeyCancelledError';
  }
}

export function passkeysSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof navigator.credentials?.get === 'function'
  );
}

export function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function descriptor(item: DescriptorJson): PublicKeyCredentialDescriptor {
  return {
    id: fromBase64Url(item.id),
    type: 'public-key',
    transports: item.transports as AuthenticatorTransport[] | undefined,
  };
}

export function creationOptions(json: CreationOptionsJson): PublicKeyCredentialCreationOptions {
  return {
    rp: json.rp,
    user: { ...json.user, id: fromBase64Url(json.user.id) },
    challenge: fromBase64Url(json.challenge),
    pubKeyCredParams: json.pubKeyCredParams,
    timeout: json.timeout,
    excludeCredentials: (json.excludeCredentials ?? []).map(descriptor),
    authenticatorSelection: json.authenticatorSelection,
    attestation: json.attestation ?? 'none',
  };
}

export function requestOptions(json: RequestOptionsJson): PublicKeyCredentialRequestOptions {
  return {
    challenge: fromBase64Url(json.challenge),
    rpId: json.rpId,
    timeout: json.timeout,
    allowCredentials: (json.allowCredentials ?? []).map(descriptor),
    userVerification: json.userVerification ?? 'required',
  };
}

async function ceremony(run: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
  if (!passkeysSupported()) throw new Error('This browser does not support passkeys.');
  let credential: Credential | null;
  try {
    credential = await run();
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError' || name === 'AbortError') throw new PasskeyCancelledError();
    if (name === 'InvalidStateError') {
      throw new Error('This device already has a passkey for your account.', { cause: error });
    }
    if (name === 'SecurityError') {
      throw new Error('Passkeys are not available at this web address.', { cause: error });
    }
    throw new Error('Your passkey could not be used. Try again.', { cause: error });
  }
  if (!credential) throw new PasskeyCancelledError();
  return credential as PublicKeyCredential;
}

function envelope(credential: PublicKeyCredential) {
  const attachment = credential.authenticatorAttachment;
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: 'public-key' as const,
    clientExtensionResults: {},
    ...(attachment === 'platform' || attachment === 'cross-platform'
      ? { authenticatorAttachment: attachment }
      : {}),
  };
}

export async function signInWithPasskey(): Promise<void> {
  if (!passkeysSupported()) throw new Error('This browser does not support passkeys.');
  const { challengeId, options } = await api<Ceremony<RequestOptionsJson>>(
    '/auth/passkeys/login/options',
    { method: 'POST', body: {} },
  );
  const credential = await ceremony(() =>
    navigator.credentials.get({ publicKey: requestOptions(options) }),
  );
  const response = credential.response as AuthenticatorAssertionResponse;
  await api('/auth/passkeys/login/verify', {
    method: 'POST',
    body: {
      challengeId,
      response: {
        ...envelope(credential),
        response: {
          clientDataJSON: toBase64Url(response.clientDataJSON),
          authenticatorData: toBase64Url(response.authenticatorData),
          signature: toBase64Url(response.signature),
          ...(response.userHandle ? { userHandle: toBase64Url(response.userHandle) } : {}),
        },
      },
    },
  });
}

export async function registerPasskey(input: {
  password: string;
  code?: string;
  name?: string;
}): Promise<void> {
  if (!passkeysSupported()) throw new Error('This browser does not support passkeys.');
  const { challengeId, options } = await api<Ceremony<CreationOptionsJson>>(
    '/auth/passkeys/register/options',
    {
      method: 'POST',
      body: { password: input.password, ...(input.code ? { code: input.code } : {}) },
    },
  );
  const credential = await ceremony(() =>
    navigator.credentials.create({ publicKey: creationOptions(options) }),
  );
  const response = credential.response as AuthenticatorAttestationResponse;
  await api('/auth/passkeys/register/verify', {
    method: 'POST',
    body: {
      challengeId,
      ...(input.name ? { name: input.name } : {}),
      response: {
        ...envelope(credential),
        response: {
          clientDataJSON: toBase64Url(response.clientDataJSON),
          attestationObject: toBase64Url(response.attestationObject),
          transports: typeof response.getTransports === 'function' ? response.getTransports() : [],
        },
      },
    },
  });
}
