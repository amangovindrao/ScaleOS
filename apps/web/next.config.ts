import type { NextConfig } from 'next';

const apiInternalUrl = (process.env.API_INTERNAL_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const isProduction = process.env.NODE_ENV === 'production';

/** Headers for every response. The Content-Security-Policy (with a per-request nonce) is set in src/proxy.ts. */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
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
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/c', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/c/:path*', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ];
  },
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` },
      { source: '/healthz', destination: `${apiInternalUrl}/healthz` },
      { source: '/readyz', destination: `${apiInternalUrl}/readyz` },
    ];
  },
};

export default nextConfig;
