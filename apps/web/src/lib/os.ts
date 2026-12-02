export type Os = 'mac' | 'windows' | 'linux';

export const osLabel: Record<Os, string> = { mac: 'macOS', windows: 'Windows', linux: 'Linux' };

/** Desktop OS from a user-agent string; `null` for phones, tablets and unknowns. */
export function detectOs(userAgent: string): Os | null {
  const ua = userAgent.toLowerCase();
  if (/android|iphone|ipad|ipod/.test(ua)) return null;
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os x') || ua.includes('macintosh')) return 'mac';
  if (ua.includes('linux') || ua.includes('x11')) return 'linux';
  return null;
}
