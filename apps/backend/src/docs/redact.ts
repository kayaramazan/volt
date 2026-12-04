// F6-04 content rules (docs/decisions/F6.md): a public page shows names,
// methods, URLs, descriptions and param/header keys. Values whose KEY looks
// secret are replaced by `•••`; `{{variable}}` placeholders stay unresolved
// (the server holds no secret values). This is a key-name heuristic: a
// secret typed literally under an innocent key is not caught here (the
// desktop runs its own secret scan on the preview text).

export const REDACTED = '•••';

/** Keys whose value never goes public. */
export const SECRET_KEY = /auth|token|secret|key|pass|cookie|session|sign/i;

/** A value that is only `{{name}}` placeholders (nothing to hide). */
const PLACEHOLDER_ONLY = /^(\s*\{\{[^{}]*\}\}\s*)+$/;

export class Redactions {
  count = 0;
}

/** `value` for display: `•••` when `key` looks secret and the value is a real value. */
export function redactValue(key: string, value: string, r: Redactions): string {
  if (!value || !SECRET_KEY.test(key) || PLACEHOLDER_ONLY.test(value)) return value;
  r.count += 1;
  return REDACTED;
}

/** `a=1&token=x` style pairs (query string or fragment). */
function redactPairs(pairs: string, r: Redactions): string {
  return pairs
    .split('&')
    .map((p) => {
      const i = p.indexOf('=');
      if (i < 0) return p;
      const key = safeDecode(p.slice(0, i));
      return `${p.slice(0, i + 1)}${redactValue(key, p.slice(i + 1), r)}`;
    })
    .join('&');
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * URL for display: credentials in the authority (`user:pass@`) and secret
 * query or fragment values are replaced; `{{placeholders}}` stay as typed.
 */
export function redactUrl(url: string, r: Redactions): string {
  let rest = url;
  let hash = '';
  const h = rest.indexOf('#');
  if (h >= 0) {
    hash = rest.slice(h);
    rest = rest.slice(0, h);
  }
  let query = '';
  const q = rest.indexOf('?');
  if (q >= 0) {
    query = rest.slice(q);
    rest = rest.slice(0, q);
  }
  // scheme://user:pass@host
  const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/@]*)@/i.exec(rest);
  if (m && m[2] && m[2].replace(/\{\{[^{}]*\}\}/g, '').replace(/:/g, '') !== '') {
    r.count += 1;
    rest = `${m[1]}${REDACTED}@${rest.slice(m[0].length)}`;
  }
  if (query.length > 1) query = `?${redactPairs(query.slice(1), r)}`;
  if (hash.length > 1 && hash.includes('=')) hash = `#${redactPairs(hash.slice(1), r)}`;
  return rest + query + hash;
}
