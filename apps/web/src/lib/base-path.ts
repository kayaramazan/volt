// The site can be served from a sub-folder (GitHub Pages project site:
// user.github.io/repo/). Next adds the base path to <Link>, the router and
// its own assets; plain <a>, <img>, next/image string sources and
// window.location need it added by hand.

export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '');

/** `/pricing/` -> `/repo/pricing/` when the site lives in a sub-folder. */
export function withBase(path: string): string {
  return path.startsWith('/') ? `${BASE_PATH}${path}` : path;
}
