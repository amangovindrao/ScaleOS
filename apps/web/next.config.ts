import type { NextConfig } from 'next';

const apiInternalUrl = (process.env.API_INTERNAL_URL ?? 'http://localhost:3001').replace(/\/$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@scaleon/ui', '@scaleon/types'],
  images: { unoptimized: true },
  experimental: { workerThreads: true },
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` },
      { source: '/healthz', destination: `${apiInternalUrl}/healthz` },
      { source: '/readyz', destination: `${apiInternalUrl}/readyz` },
    ];
  },
};

export default nextConfig;
