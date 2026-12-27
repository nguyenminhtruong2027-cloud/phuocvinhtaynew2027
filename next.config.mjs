import { imageHosts } from './image-hosts.config.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  productionBrowserSourceMaps: false,
  distDir: '.next',
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'motion', 'recharts'],
  },
  images: {
    remotePatterns: imageHosts,
    minimumCacheTTL: 60,
  },
  onDemandEntries: {
    maxInactiveAge: 3 * 60 * 1000,
    pagesBufferLength: 6,
  },
  async redirects() {
    return [
      { source: '/batch-assign', destination: '/bed-management?tab=batch', permanent: false },
      { source: '/maintenance', destination: '/facilities?tab=maintenance', permanent: false },
      { source: '/security', destination: '/shift-handover?tab=security', permanent: false },
      { source: '/audit-log', destination: '/user-management?tab=audit', permanent: false },
      { source: '/db-health', destination: '/user-management?tab=db-health', permanent: false },
      { source: '/teams', destination: '/worker-management?tab=teams', permanent: false },
      { source: '/sign-up-login', destination: '/login', permanent: false },
      { source: '/ktx-3d-test', destination: '/ktx-3d', permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=()',
          },
        ],
      },
    ];
  },
};
export default nextConfig;
