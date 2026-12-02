// Bake folder inheritance into request rows for export formats that have no
// notion of folder auth/headers (Insomnia, OpenAPI, docs): `inherit` auth is
// replaced by the nearest ancestor folder's auth, and folder headers are
// prepended to the request's own (a request header of the same name wins).

import { collectInheritedHeaders, resolveEffectiveAuth, type InheritScope } from '@volt/shared';

interface FolderLike extends InheritScope {
  id: string;
  parentId: string | null;
}

interface RequestLike {
  collectionId: string | null;
  auth: Record<string, unknown>;
  headers: Array<{ key: string; value: string; enabled?: boolean }>;
}

export function bakeInheritance<R extends RequestLike>(
  requests: R[],
  collections: readonly FolderLike[],
): R[] {
  const byId = new Map(collections.map((c) => [c.id, c]));
  const chainOf = (collectionId: string | null): FolderLike[] => {
    const chain: FolderLike[] = [];
    let cur = collectionId ? byId.get(collectionId) : undefined;
    while (cur && chain.length < 100) {
      chain.push(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  };
  return requests.map((r) => {
    const chain = chainOf(r.collectionId);
    const own = new Set(
      (r.headers ?? []).filter((h) => h.enabled !== false && h.key).map((h) => h.key.toLowerCase()),
    );
    const inherited = collectInheritedHeaders(chain)
      .filter((h) => !own.has(h.key.toLowerCase()))
      .map((h) => ({ id: `inherited-${h.key}`, key: h.key, value: h.value, enabled: true }));
    return {
      ...r,
      auth: resolveEffectiveAuth(r.auth, chain).auth,
      headers: [...inherited, ...(r.headers ?? [])],
    };
  });
}
