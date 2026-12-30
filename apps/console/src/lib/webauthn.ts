/** Minimal bridge between the browser's WebAuthn API and the JSON the console API expects. */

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
  hints?: string[];
}

export interface RequestOptionsJson {
  challenge: string;
  rpId?: string;
  timeout?: number;
  allowCredentials?: DescriptorJson[];
  userVerification?: UserVerificationRequirement;
  hints?: string[];
}

export interface Challenge<T> {
  challengeId: string;
  options: T;
}

export function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): ArrayBuffer {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function descriptors(list: DescriptorJson[] | undefined): PublicKeyCredentialDescriptor[] {
  return (list ?? []).map((item) => ({
    id: fromBase64Url(item.id),
    type: item.type,
    ...(item.transports?.length ? { transports: item.transports as AuthenticatorTransport[] } : {}),
  }));
}

function common(credential: PublicKeyCredential) {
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

const CANCELLED = 'The security key check was cancelled, timed out, or the key is not registered.';
const MESSAGES: Record<string, string> = {
  InvalidStateError: 'This security key is already registered. Use a different key.',
  NotAllowedError: CANCELLED,
  AbortError: CANCELLED,
  SecurityError: 'Security keys do not work on this address. Open the configured console address.',
};

async function ceremony(run: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('This browser cannot use security keys here. Open the console over HTTPS.');
  }
  let credential: Credential | null;
  try {
    credential = await run();
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    throw new Error(MESSAGES[name] ?? 'The security key could not be used. Try again.', {
      cause: error,
    });
  }
  if (!credential) throw new Error('No security key was provided.');
  return credential as PublicKeyCredential;
}

export async function createCredential(options: CreationOptionsJson) {
  const publicKey: PublicKeyCredentialCreationOptions & { hints?: string[] } = {
    rp: options.rp,
    user: { ...options.user, id: fromBase64Url(options.user.id) },
    challenge: fromBase64Url(options.challenge),
    pubKeyCredParams: options.pubKeyCredParams,
    timeout: options.timeout,
    excludeCredentials: descriptors(options.excludeCredentials),
    authenticatorSelection: options.authenticatorSelection,
    attestation: options.attestation ?? 'none',
    hints: options.hints ?? ['security-key'],
  };
  const credential = await ceremony(() => navigator.credentials.create({ publicKey }));
  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports().slice(0, 8) : [];
  return {
    ...common(credential),
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      attestationObject: toBase64Url(response.attestationObject),
      transports,
    },
  };
}

export async function getAssertion(options: RequestOptionsJson) {
  const publicKey: PublicKeyCredentialRequestOptions & { hints?: string[] } = {
    challenge: fromBase64Url(options.challenge),
    rpId: options.rpId,
    timeout: options.timeout,
    allowCredentials: descriptors(options.allowCredentials),
    userVerification: options.userVerification ?? 'required',
    hints: options.hints ?? ['security-key'],
  };
  const credential = await ceremony(() => navigator.credentials.get({ publicKey }));
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    ...common(credential),
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      authenticatorData: toBase64Url(response.authenticatorData),
      signature: toBase64Url(response.signature),
      ...(response.userHandle && response.userHandle.byteLength > 0
        ? { userHandle: toBase64Url(response.userHandle) }
        : {}),
    },
  };
}

/** Reads `#token=…` from an enrollment link. */
export function enrollmentTokenFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
