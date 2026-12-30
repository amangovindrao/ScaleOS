import type { NextConfig } from 'next';

// Deliberately ignores API_INTERNAL_URL, which points at the customer API.
const consoleApiUrl = (process.env.CONSOLE_API_INTERNAL_URL || 'http://127.0.0.1:3002').replace(
  /\/$/,
  '',
);
const isProduction = process.env.NODE_ENV === 'production';

/** Headers for every response. The Content-Security-Policy (with a per-request nonce) is set in src/proxy.ts. */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // same-origin keeps the Origin header the console API checks on every change.
  { key: 'Referrer-Policy', value: 'same-origin' },
  {
    key: 'Permissions-Policy',
    value:
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  ...(isProduction
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }]
    : []),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@scaleos/ui', '@scaleos/types'],
  images: { unoptimized: true },
  experimental: { workerThreads: true },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${consoleApiUrl}/api/:path*` }];
  },
};

export default nextConfig;
