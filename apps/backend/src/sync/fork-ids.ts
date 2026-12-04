import { createHash } from 'node:crypto';

/** RFC 4122 UUIDv5 of `name` in the namespace `namespace` (a UUID string). */
export function uuidV5(name: string, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const h = createHash('sha1').update(ns).update(name, 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** Id of the fork-side copy of a source row (F6-03: UUIDv5(forkId, sourceId)). */
export const forkIdOf = (forkId: string, sourceRowId: string): string => uuidV5(sourceRowId, forkId);

/** Pair key of a row that exists only on the fork side (derived, so a retry gives the same id). */
export const sourceKeyOf = (forkId: string, forkRowId: string): string => uuidV5(`rev:${forkRowId}`, forkId);
