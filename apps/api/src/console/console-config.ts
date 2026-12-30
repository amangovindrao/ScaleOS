import { BlockList, isIP } from 'node:net';

/**
 * Owner Console settings (separate process, separate domain). Read at call time so tests can vary them.
 * See docs/OWNER_CONSOLE.md.
 */
export interface ConsoleConfig {
  port: number;
  host: string;
  /** Exact origin of the console web app, e.g. https://console.scaleos.example */
  webOrigin: string;
  /** WebAuthn relying party id: the console's host name, e.g. console.scaleos.example */
  rpId: string;
  rpName: string;
  databaseUrl: string;
  cookieName: string;
  cookieSecure: boolean;
  sessionIdleMs: number;
  sessionTtlMs: number;
  reverifyWindowMs: number;
  challengeTtlMs: number;
  enrollmentTtlMs: number;
  /** Optional client IPs or CIDR ranges allowed to reach the console (in addition to any VPN). */
  ipAllowlist: string[];
  /** Number of reverse proxies in front of the console API whose X-Forwarded-For is trusted. */
  trustProxyHops: number;
  /** Requests per minute, per client IP, for each public route. */
  publicRateLimit: number;
  /** Requests per minute, per client IP, across signed-in routes. */
  rateLimit: number;
  /** Optional file that receives one JSON line per audit event. */
  auditExportFile: string | null;
  isProduction: boolean;
}

export const REQUIRED_OWNER_KEYS = 2;

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function parseOrigin(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('CONSOLE_WEB_ORIGIN must be an absolute URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('CONSOLE_WEB_ORIGIN must use http or https');
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('CONSOLE_WEB_ORIGIN must be an origin only (scheme, host and port)');
  }
  return url;
}

/** IPv4-mapped IPv6 addresses (::ffff:10.0.0.1) are compared as IPv4. */
export function normalizeIp(ip: string): string {
  const trimmed = ip.trim().toLowerCase();
  return trimmed.startsWith('::ffff:') && isIP(trimmed.slice(7)) === 4 ? trimmed.slice(7) : trimmed;
}

function buildAllowlist(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [rawAddress = '', prefix, extra] = entry.split('/');
    const address = normalizeIp(rawAddress);
    const family = isIP(address);
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (family === 0 || extra !== undefined) {
      throw new Error('CONSOLE_IP_ALLOWLIST contains an invalid IP address or CIDR range');
    }
    if (prefix === undefined) {
      list.addAddress(address, type);
      continue;
    }
    const bits = /^\d{1,3}$/.test(prefix) ? Number(prefix) : -1;
    if (bits < 0 || bits > (family === 6 ? 128 : 32)) {
      throw new Error('CONSOLE_IP_ALLOWLIST contains an invalid CIDR range');
    }
    list.addSubnet(address, bits, type);
  }
  return list;
}

let cachedAllowlist: { key: string; list: BlockList } | null = null;

/** An empty allowlist allows every address; the VPN or zero-trust gateway is then the only filter. */
export function isIpAllowed(ip: string | undefined | null, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true;
  if (!ip) return false;
  const address = normalizeIp(ip);
  const family = isIP(address);
  if (family === 0) return false;
  const key = allowlist.join(',');
  if (cachedAllowlist?.key !== key) cachedAllowlist = { key, list: buildAllowlist(allowlist) };
  return cachedAllowlist.list.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

export function getConsoleConfig(source: NodeJS.ProcessEnv = process.env): ConsoleConfig {
  const isProduction = source.NODE_ENV === 'production';
  const databaseUrl =
    source.DATABASE_URL_CONSOLE || (isProduction ? '' : source.DATABASE_URL || '');
  if (!databaseUrl) throw new Error('DATABASE_URL_CONSOLE is required for the Owner Console');

  const secureSetting = source.CONSOLE_COOKIE_SECURE;
  if (secureSetting && secureSetting !== 'true' && secureSetting !== 'false') {
    throw new Error('CONSOLE_COOKIE_SECURE must be true or false');
  }
  if (isProduction && !source.CONSOLE_WEB_ORIGIN) {
    throw new Error('CONSOLE_WEB_ORIGIN is required in production');
  }
  const origin = parseOrigin(source.CONSOLE_WEB_ORIGIN || 'http://localhost:3200');
  const cookieSecure = secureSetting
    ? secureSetting === 'true'
    : isProduction || origin.protocol === 'https:';
  if (isProduction && origin.protocol !== 'https:') {
    throw new Error('CONSOLE_WEB_ORIGIN must use https in production');
  }
  if (isProduction && !cookieSecure) {
    throw new Error('CONSOLE_COOKIE_SECURE cannot be false in production');
  }

  const rpId = (source.CONSOLE_RP_ID || origin.hostname).toLowerCase();
  if (origin.hostname !== rpId && !origin.hostname.endsWith(`.${rpId}`)) {
    throw new Error('CONSOLE_RP_ID must be the host of CONSOLE_WEB_ORIGIN or a parent domain');
  }

  const ipAllowlist = (source.CONSOLE_IP_ALLOWLIST ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  buildAllowlist(ipAllowlist);

  const hops = source.CONSOLE_TRUST_PROXY_HOPS;
  if (hops && !/^[0-5]$/.test(hops)) {
    throw new Error('CONSOLE_TRUST_PROXY_HOPS must be a whole number from 0 to 5');
  }

  return {
    port: int(source.CONSOLE_API_PORT, 3002, 1, 65535),
    host: source.CONSOLE_API_HOST || '127.0.0.1',
    webOrigin: origin.origin,
    rpId,
    rpName: source.CONSOLE_RP_NAME || 'ScaleOs Owner Console',
    databaseUrl,
    cookieName: cookieSecure ? '__Host-scaleos_owner' : 'scaleos_owner',
    cookieSecure,
    sessionIdleMs: int(source.CONSOLE_SESSION_IDLE_MINUTES, 15, 5, 60) * 60_000,
    sessionTtlMs: int(source.CONSOLE_SESSION_TTL_HOURS, 8, 1, 12) * 3_600_000,
    reverifyWindowMs: int(source.CONSOLE_REVERIFY_MINUTES, 5, 1, 15) * 60_000,
    challengeTtlMs: 5 * 60_000,
    enrollmentTtlMs: int(source.CONSOLE_ENROLLMENT_TTL_MINUTES, 30, 5, 120) * 60_000,
    ipAllowlist,
    trustProxyHops: hops ? Number(hops) : 0,
    publicRateLimit: int(source.CONSOLE_PUBLIC_RATE_LIMIT, 10, 3, 1000),
    rateLimit: int(source.CONSOLE_RATE_LIMIT, 300, 30, 10_000),
    auditExportFile: source.CONSOLE_AUDIT_EXPORT_FILE || null,
    isProduction,
  };
}
