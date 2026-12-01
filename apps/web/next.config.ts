import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@framenex/shared', '@framenex/timeline-engine'],
};

export default nextConfig;
