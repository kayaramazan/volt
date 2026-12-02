export interface InheritScope {
    id?: string;
    name?: string;
    auth?: unknown;
    headers?: unknown;
}
export type AuthLike = {
    type: string;
    [k: string]: unknown;
};
export interface EffectiveAuth {
    auth: AuthLike;
    /** Folder the auth came from; null when it's the request's own (or none). */
    source: InheritScope | null;
}
/**
 * Resolve `inherit` auth against a folder chain ordered direct-parent first
 * (the order `collectColChain` produces). Missing auth on a folder counts as
 * `inherit`. Nothing to inherit → `{ type: 'none' }`.
 */
export declare function resolveEffectiveAuth(auth: unknown, chainDeepestFirst: readonly InheritScope[]): EffectiveAuth;
export interface InheritedHeader {
    key: string;
    value: string;
    source: InheritScope;
}
/**
 * Enabled folder headers in effect for a request in this chain (direct-parent
 * first). A deeper folder overrides a shallower one with the same name.
 * Returned in root → deepest order.
 */
export declare function collectInheritedHeaders(chainDeepestFirst: readonly InheritScope[]): InheritedHeader[];
