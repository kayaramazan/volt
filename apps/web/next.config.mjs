/** @type {import('next').NextConfig} */
const nextConfig = {
  // Fully static: the site is served from a CDN, the API lives on its own host.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
