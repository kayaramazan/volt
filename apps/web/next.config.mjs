/** @type {import('next').NextConfig} */
// Set when the site is served from a sub-folder (GitHub Pages project site).
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '');

const nextConfig = {
  ...(basePath ? { basePath } : {}),
  // Fully static: the site is served from a CDN, the API lives on its own host.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
