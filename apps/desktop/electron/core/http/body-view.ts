// Turns response bytes held in main into what the renderer displays
// (F0.5 P-02/P-03): decoded text, raw image bytes, or a binary/temp-file
// marker. Also the reload chain (main LRU -> history row -> evicted) and the
// "Format anyway" re-indenter for large bodies.
//
// Text/binary detection mirrors src/lib/util.ts (tryDecodeBase64) so small
// responses look exactly as before. No electron import (unit-testable).

import { LARGE_BODY_THRESHOLD, type ResponseBodyPayload } from '@volt/shared';

import type { BodyLru, CachedBody } from './body-cache';

export interface HistoryBodyRow {
  body: Buffer | null;
  contentType: string | null;
  size: number | null;
}

export interface ResolveDeps {
  cache: BodyLru;
  /** History row for the id (undefined = no row). May throw on a DB error. */
  loadHistory: (id: string) => HistoryBodyRow | undefined;
}

/**
 * Body for a responseId: main LRU first, then the history row's stored body,
 * else `evicted` (body never stored or dropped). A history hit is put back in
 * the LRU since the tab that asked is likely to ask again.
 */
export function resolveBody(
  id: string,
  opts: { format?: boolean },
  deps: ResolveDeps,
): ResponseBodyPayload {
  const hit = deps.cache.get(id);
  if (hit) return payloadFromCached(hit, opts);
  const row = deps.loadHistory(id);
  if (row && row.body && row.body.length > 0) {
    const entry: CachedBody = {
      body: row.body,
      tempFile: null,
      contentType: row.contentType,
      size: row.body.length,
    };
    deps.cache.set(id, entry);
    return payloadFromCached(entry, opts);
  }
  if (row && row.body && row.body.length === 0) {
    return { kind: 'text', text: '', large: false };
  }
  return { kind: 'evicted', size: row ? (row.size ?? null) : null };
}

function payloadFromCached(e: CachedBody, opts: { format?: boolean }): ResponseBodyPayload {
  if (!e.body) return e.tempFile ? { kind: 'tempfile', size: e.size } : { kind: 'evicted', size: e.size };
  return toPayload(e.body, e.contentType, opts);
}

/** Bytes -> display payload. Text is decoded once, here, straight from the Buffer. */
export function toPayload(
  buf: Buffer,
  contentType: string | null,
  opts: { format?: boolean } = {},
): ResponseBodyPayload {
  const mime = mimeOf(contentType) ?? '';
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
    // Structured clone copies the whole backing ArrayBuffer; pooled Buffers
    // share one, so hand IPC an exact-size copy in that case.
    const exact = buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength;
    return { kind: 'image', bytes: exact ? new Uint8Array(buf.buffer, 0, buf.byteLength) : new Uint8Array(buf) };
  }
  if (isBinary(buf, mime)) return { kind: 'binary', size: buf.length };
  const large = buf.length > LARGE_BODY_THRESHOLD;
  const text = decodeText(buf, charsetOf(contentType));
  if (!opts.format) return { kind: 'text', text, large };
  const formatted = formatBody(text, mime);
  return formatted == null
    ? { kind: 'text', text: '', large, formatted: false }
    : { kind: 'text', text: formatted, large, formatted: true };
}

/** Text of a body for scripts / MCP, same decoding as the viewer. */
export function bodyText(buf: Buffer, contentType: string | null): string {
  return decodeText(buf, charsetOf(contentType));
}

export function isBinary(buf: Buffer, mime: string): boolean {
  if (mime && isBinaryContentType(mime)) return true;
  const knownText = Boolean(mime && isTextContentType(mime));
  if (knownText) return false;
  // Unknown / missing content-type: a NUL byte early on means "not text".
  const n = Math.min(buf.length, 1024);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

function decodeText(buf: Buffer, charset: string | null): string {
  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    try {
      return new TextDecoder(charset).decode(buf);
    } catch {
      // Unknown label — fall back to UTF-8.
    }
  }
  // Buffer#toString decodes without an intermediate copy; invalid sequences
  // become U+FFFD like the renderer's non-fatal TextDecoder.
  return buf.toString('utf-8');
}

export function mimeOf(contentType: string | null | undefined): string | null {
  if (!contentType) return null;
  const base = contentType.split(';')[0]!.trim().toLowerCase();
  return base || null;
}

function charsetOf(contentType: string | null | undefined): string | null {
  if (!contentType) return null;
  const m = /;\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType);
  return m?.[1]?.toLowerCase() ?? null;
}

function isTextContentType(mime: string): boolean {
  return (
    mime.startsWith('text/') ||
    mime.startsWith('message/') ||
    mime.endsWith('+json') ||
    mime.endsWith('+xml') ||
    mime.includes('json') ||
    mime === 'application/xml' ||
    mime === 'application/xml-dtd' ||
    mime === 'application/xslt+xml' ||
    mime.includes('javascript') ||
    mime.includes('ecmascript') ||
    mime.includes('html') ||
    mime.includes('css') ||
    mime.includes('yaml') ||
    mime.includes('toml') ||
    mime === 'application/x-www-form-urlencoded' ||
    mime === 'application/graphql' ||
    mime === 'application/sql' ||
    mime === 'application/x-sh' ||
    mime === 'application/x-httpd-php' ||
    mime === 'application/x-ndjson' ||
    mime === 'application/jwt'
  );
}

function isBinaryContentType(mime: string): boolean {
  if (isTextContentType(mime)) return false;
  return (
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime.startsWith('font/') ||
    mime.startsWith('multipart/') ||
    mime === 'application/octet-stream' ||
    mime === 'application/pdf' ||
    mime === 'application/zip' ||
    mime === 'application/gzip' ||
    mime === 'application/x-tar' ||
    mime === 'application/wasm' ||
    mime === 'application/x-protobuf' ||
    mime === 'application/protobuf' ||
    mime === 'application/msgpack' ||
    mime === 'application/x-msgpack' ||
    mime.startsWith('application/vnd.')
  );
}

// ─────────────────────────────────────────────────────────
// "Format anyway" for large bodies
// ─────────────────────────────────────────────────────────

/** Re-indent JSON or XML; null when the body is neither or is malformed. */
export function formatBody(text: string, mime: string): string | null {
  const first = firstNonSpace(text);
  if (mime.includes('json') || first === '{' || first === '[') return reindentJson(text);
  if (mime.includes('xml') || mime.includes('html') || first === '<') return reindentXml(text);
  return null;
}

function firstNonSpace(s: string): string {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13 && c !== 0xfeff) return s[i]!;
  }
  return '';
}

/**
 * O(n) JSON re-indenter: copies strings and literals verbatim (64-bit ids keep
 * their digits), never builds an object graph. Checks bracket balance and
 * string termination; returns null on mismatch or a non-object/array root.
 */
export const MAX_JSON_FORMAT_DEPTH = 256;

export function reindentJson(text: string, indent = 2): string | null {
  const first = firstNonSpace(text);
  if (first !== '{' && first !== '[') return null;
  const parts: string[] = [];
  const stack: number[] = [];
  const pads: string[] = [''];
  const pad = (d: number) => {
    while (pads.length <= d) pads.push(' '.repeat(indent * pads.length));
    return pads[d]!;
  };
  const n = text.length;
  // Only added indentation is counted: copied content is at most n.
  const maxPad = n * 3 + 1024 * 1024;
  let padLen = 0;
  let i = 0;
  let closedRoot = false;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 0xfeff) {
      i++;
      continue;
    }
    if (closedRoot) return null; // trailing garbage after the root value
    if (c === 34 /* " */) {
      let j = i + 1;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 92 /* \ */) j += 2;
        else if (d === 34) break;
        else j++;
      }
      if (j >= n) return null; // unterminated string
      parts.push(text.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    if (c === 123 /* { */ || c === 91 /* [ */) {
      const closer = c === 123 ? 125 : 93;
      let j = i + 1;
      while (j < n && isWs(text.charCodeAt(j))) j++;
      if (text.charCodeAt(j) === closer) {
        parts.push(c === 123 ? '{}' : '[]');
        i = j + 1;
        if (stack.length === 0) closedRoot = true;
        continue;
      }
      stack.push(closer);
      if (stack.length > MAX_JSON_FORMAT_DEPTH) return null;
      if ((padLen += stack.length * indent + 1) > maxPad) return null;
      parts.push(text[i]!, '\n', pad(stack.length));
      i++;
      continue;
    }
    if (c === 125 /* } */ || c === 93 /* ] */) {
      if (stack.pop() !== c) return null;
      if ((padLen += stack.length * indent + 1) > maxPad) return null;
      parts.push('\n', pad(stack.length), text[i]!);
      i++;
      if (stack.length === 0) closedRoot = true;
      continue;
    }
    if (stack.length === 0) return null; // content outside the root container
    if (c === 44 /* , */) {
      if ((padLen += stack.length * indent + 1) > maxPad) return null;
      parts.push(',\n', pad(stack.length));
      i++;
      continue;
    }
    if (c === 58 /* : */) {
      parts.push(': ');
      i++;
      continue;
    }
    // Literal (number / true / false / null): copy the run as is.
    let j = i + 1;
    while (j < n) {
      const d = text.charCodeAt(j);
      if (isWs(d) || d === 44 || d === 58 || d === 93 || d === 125 || d === 91 || d === 123 || d === 34) break;
      j++;
    }
    parts.push(text.slice(i, j));
    i = j;
  }
  if (stack.length !== 0 || !closedRoot) return null;
  return parts.join('');
}

function isWs(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

/**
 * XML / HTML re-indenter (same output as the renderer's prettyPrintXml for
 * small bodies). Keeps `<a>text</a>` on one line; best effort, not a validator.
 */
export function reindentXml(xml: string, indent = 2): string | null {
  const tokens = xml.match(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[^>]+>|[^<]+/g);
  if (!tokens || !tokens.some((t) => t.startsWith('<'))) return null;
  type Line = { kind: 'open' | 'close' | 'self' | 'text' | 'merged'; s: string; depth: number };
  const lines: Line[] = [];
  let depth = 0;
  for (const raw of tokens) {
    let kind: Line['kind'];
    let s = raw;
    if (raw.startsWith('</')) kind = 'close';
    else if (raw.startsWith('<?') || raw.startsWith('<!')) kind = 'self';
    else if (raw.startsWith('<')) kind = /\/\s*>$/.test(raw) ? 'self' : 'open';
    else {
      s = raw.trim();
      if (!s) continue;
      kind = 'text';
    }
    if (kind === 'close') {
      depth = Math.max(0, depth - 1);
      const last = lines[lines.length - 1];
      const prev = lines[lines.length - 2];
      if (last && last.kind === 'open' && last.depth === depth) {
        last.kind = 'merged';
        last.s += s;
        continue;
      }
      if (last && last.kind === 'text' && prev && prev.kind === 'open' && prev.depth === depth) {
        lines.pop();
        prev.kind = 'merged';
        prev.s += last.s + s;
        continue;
      }
      lines.push({ kind, s, depth });
      continue;
    }
    lines.push({ kind, s, depth });
    if (kind === 'open') depth++;
  }
  const pad = ' '.repeat(indent);
  return lines.map((l) => pad.repeat(l.depth) + l.s).join('\n');
}
