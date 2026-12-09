// HTTP execution engine.
//
// Built on undici (Node.js's modern fetch implementation). Captures detailed
// timing breakdown per phase (DNS / TCP / TLS / TTFB / download), supports
// streaming, and honors AbortController for cancellation.
//
// Variable substitution happens BEFORE this layer (in send-request.ts).
// This module just takes a ResolvedRequest and produces an EngineOutput: the
// IPC SendRequestOutput shape, except the body stays a Buffer (F0.5 P-03: no
// base64, the main process owns the bytes; the IPC handler decides what the
// renderer gets).

import { Agent, ProxyAgent, request as undiciRequest, type Dispatcher } from 'undici';
import { RESPONSE_BODY_MAX_BYTES, type ResolvedRequest, type SendRequestOutput } from '@volt/shared';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { STATUS_CODES } from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

import type { CookieJar } from './cookies';


/**
 * What the engine needs from its host. The desktop wires the database and the
 * userData folder in http/engine.ts; the CLI and tests use the defaults.
 */
export interface EngineHost {
  /** Default headers added to every request (Settings → Default headers). */
  autoHeaders(): Array<{ key: string; value: string; enabled: boolean }>;
  /** Folder for response bodies too large to keep in memory. */
  tempDir(): string;
  /** The proxy a request to `url` goes through, or null for a direct connection. */
  proxyFor(url: URL): Promise<ProxyTarget | null>;
  /** The cookie jar, or null when cookies are not kept. */
  cookieJar(): CookieJar | null;
}

/** An HTTP(S) proxy. `token` is the Proxy-Authorization value ("Basic …"). */
export interface ProxyTarget {
  uri: string;
  token?: string;
}

let host: EngineHost = {
  autoHeaders: () => [],
  tempDir: () => path.join(os.tmpdir(), 'chita-temp-responses'),
  proxyFor: async () => null,
  cookieJar: () => null,
};
export function setEngineHost(h: Partial<EngineHost>): void {
  host = { ...host, ...h };
}

type IpcSuccess = Extract<SendRequestOutput, { ok: true }>;
export type EngineSuccess = Omit<IpcSuccess, 'responseId' | 'body' | 'preScript' | 'postScript'> & {
  /** Decoded body bytes; null when spilled to `bodyTempFile` (>10 MB). */
  body: Buffer | null;
};
export type EngineFailure = Omit<Extract<SendRequestOutput, { ok: false }>, 'preScript' | 'postScript'>;
export type EngineOutput = EngineSuccess | EngineFailure;

// In-flight requests, keyed by inFlightId. Cancellable via AbortController.
const inFlight = new Map<string, AbortController>();

// Shared agents — connection pooling improves perf for repeat requests to the
// same host. One per (TLS verification, proxy) pair, cached so a send never
// leaks an agent and its sockets.
const AGENT_OPTIONS = { keepAliveTimeout: 30_000, keepAliveMaxTimeout: 60_000 };
const agents = new Map<string, Dispatcher>();
function getDispatcher(ignoreTlsErrors: boolean, proxy: ProxyTarget | null): Dispatcher {
  const key = `${ignoreTlsErrors ? 'insecure' : 'verify'}|${proxy ? `${proxy.uri}|${proxy.token ?? ''}` : ''}`;
  let agent = agents.get(key);
  if (!agent) {
    const tls = ignoreTlsErrors ? { rejectUnauthorized: false } : {};
    agent = proxy
      ? new ProxyAgent({
          ...AGENT_OPTIONS,
          uri: proxy.uri,
          token: proxy.token,
          // requestTls: the connection to the target through the tunnel.
          requestTls: { timeout: 30_000, ...tls },
          proxyTls: { timeout: 30_000, ...tls },
        })
      : new Agent({ ...AGENT_OPTIONS, connect: { timeout: 30_000, ...tls } });
    // A changed proxy setting leaves old agents behind; keep the map small.
    if (agents.size >= 8) {
      const [oldKey, old] = agents.entries().next().value as [string, Dispatcher];
      agents.delete(oldKey);
      void old.close().catch(() => {});
    }
    agents.set(key, agent);
  }
  return agent;
}

const MAX_REDIRECTS = 10;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export async function executeRequest(
  inFlightId: string,
  req: ResolvedRequest,
): Promise<EngineOutput> {
  const controller = new AbortController();
  inFlight.set(inFlightId, controller);

  const t0 = performance.now();
  const timing = {
    dnsMs: null as number | null,
    tcpMs: null as number | null,
    tlsMs: null as number | null,
    ttfbMs: null as number | null,
    downloadMs: null as number | null,
    totalMs: 0,
  };

  // Timeout handling — wraps abort signal. 0 = no timeout (Postman semantics).
  const timeoutId =
    req.timeoutMs > 0
      ? setTimeout(() => {
          controller.abort(new DOMException('Request timeout', 'TimeoutError'));
        }, req.timeoutMs)
      : null;

  try {
    const url = normalizeUrl(req.url);
    // Build body based on type
    const { body, contentType } = serializeBody(req);

    // Merge content-type into headers if applicable and not already set
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      // undici throws on hop-by-hop / framing headers (and on a Content-Length
      // that doesn't match the body it computes). Postman manages these
      // itself too, so drop them instead of failing the whole request.
      if (FORBIDDEN_REQUEST_HEADERS.has(k.trim().toLowerCase())) continue;
      if (k.trim().toLowerCase() === 'connection' && !/^(close|keep-alive)$/i.test(v.trim())) continue;
      headers[k.trim()] = v;
    }
    if (contentType && !headerHas(headers, 'content-type')) {
      headers['Content-Type'] = contentType;
    }
    // Merge enabled auto-headers — user-defined entries (already in `headers`)
    // win on case-insensitive name match.
    for (const h of host.autoHeaders()) {
      if (!h.enabled || !h.key) continue;
      if (headerHas(headers, h.key)) continue;
      const value = resolveAutoValue(h.key, h.value, url);
      if (value !== null) headers[h.key] = value;
    }

    // Mark TTFB time after we get the first byte of the response.
    let ttfbMark: number | null = null;

    // Redirects are followed here, not by undici, so that every hop gets the
    // jar's cookies for its own URL, stores the cookies it sets (a login that
    // answers 302 + Set-Cookie) and goes through the right proxy.
    const jar = host.cookieJar();
    let hopUrl = url;
    let hopMethod: string = req.method;
    let hopBody = body;
    let hopHeaders = headers;
    let response: Awaited<ReturnType<typeof undiciRequest>>;
    for (let hop = 0; ; hop++) {
      const target = new URL(hopUrl);
      const sendHeaders = { ...hopHeaders };
      if (jar) {
        const key = Object.keys(sendHeaders).find((k) => k.toLowerCase() === 'cookie');
        const merged = jar.cookieHeader(target, key ? sendHeaders[key] : undefined);
        if (key) delete sendHeaders[key];
        if (merged) sendHeaders.Cookie = merged;
      }
      response = await undiciRequest(hopUrl, {
        method: hopMethod as never,
        headers: sendHeaders,
        body: hopBody,
        signal: controller.signal,
        maxRedirections: 0,
        dispatcher: getDispatcher(req.ignoreTlsErrors, await host.proxyFor(target)),
        throwOnError: false,
      });
      if (jar) {
        const set = response.headers['set-cookie'];
        if (set) jar.setFromResponse(target, Array.isArray(set) ? set : [set]);
      }
      const location = response.headers.location;
      if (
        !req.followRedirects ||
        hop >= MAX_REDIRECTS ||
        !REDIRECT_STATUS.has(response.statusCode) ||
        typeof location !== 'string'
      ) {
        break;
      }
      let next: URL;
      try {
        next = new URL(location, hopUrl);
      } catch {
        break;
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') break;
      // The redirect's own body is not shown; release the connection.
      await response.body.dump();
      const crossOrigin = next.origin !== target.origin;
      const toGet = response.statusCode === 303 && hopMethod !== 'HEAD';
      hopHeaders = Object.fromEntries(
        Object.entries(hopHeaders).filter(([k]) => {
          const name = k.toLowerCase();
          if (name === 'host') return false;
          // Credentials never follow a redirect to another origin.
          if (crossOrigin && (name === 'authorization' || name === 'cookie' || name === 'proxy-authorization')) return false;
          if (toGet && name.startsWith('content-')) return false;
          return true;
        }),
      );
      if (toGet) {
        hopMethod = 'GET';
        hopBody = null;
      }
      hopUrl = next.toString();
    }

    ttfbMark = performance.now();
    timing.ttfbMs = Math.round(ttfbMark - t0);

    // Collect headers
    const responseHeaders: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(response.headers)) {
      if (Array.isArray(v)) {
        v.forEach((vv) => responseHeaders.push([k, vv]));
      } else if (typeof v === 'string') {
        responseHeaders.push([k, v]);
      }
    }

    const contentTypeHeader = pickHeader(responseHeaders, 'content-type') ?? null;

    // Stream body, with size cap. If it exceeds RESPONSE_BODY_MAX_BYTES,
    // write the rest to a tempfile and return the path.
    const raw = await consumeBody(response.body as unknown as Readable);
    // Transparently decompress gzip / deflate / br bodies. undici's low-level
    // `request()` does NOT do this for us (unlike fetch), so without this step
    // any server honoring our `Accept-Encoding` auto-header would hand the UI
    // a blob of compressed bytes that renders as mojibake.
    const contentEncoding = pickHeader(responseHeaders, 'content-encoding') ?? null;
    const { bodyBuffer, bodyTempFile, bodySize } = await decodeBody(raw, contentEncoding);
    const downloadEnd = performance.now();
    timing.downloadMs = Math.round(downloadEnd - ttfbMark);
    timing.totalMs = Math.round(downloadEnd - t0);

    return {
      ok: true,
      statusCode: response.statusCode,
      // undici doesn't expose the wire reason phrase; use the standard one.
      statusText: STATUS_CODES[response.statusCode] ?? '',
      headers: responseHeaders,
      body: bodyBuffer,
      bodyTempFile,
      bodyContentType: contentTypeHeader,
      bodySizeBytes: bodySize,
      timing,
    };
  } catch (err) {
    timing.totalMs = Math.round(performance.now() - t0);
    const { code, message } = classifyError(err);
    return {
      ok: false,
      errorCode: code,
      errorMessage: message,
      timing,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    inFlight.delete(inFlightId);
  }
}

export function cancelRequest(inFlightId: string): boolean {
  const controller = inFlight.get(inFlightId);
  if (!controller) return false;
  controller.abort();
  inFlight.delete(inFlightId);
  return true;
}

// ─────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────

function serializeBody(req: ResolvedRequest): {
  body: string | Buffer | Readable | null;
  contentType: string | null;
} {
  const body = req.body;
  switch (body.type) {
    case 'none':
      return { body: null, contentType: null };
    case 'raw':
      return { body: body.content, contentType: null };  // user controls Content-Type via headers
    case 'form': {
      // multipart/form-data — undici handles via FormData
      // But for simplicity (and to support file paths), we build manually with a boundary.
      const boundary = `----VoltFormBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
      const parts: Buffer[] = [];
      for (const field of body.fields) {
        const name = escapeFormDataName(field.key);
        if (field.kind === 'text') {
          parts.push(
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${field.value}\r\n`,
            ),
          );
        } else {
          // file
          if (!field.value) {
            throw new Error(`No file selected for form field "${field.key}".`);
          }
          if (!fs.existsSync(field.value)) {
            throw new Error(`File not found: ${field.value}`);
          }
          const fileBuf = fs.readFileSync(field.value);
          const filename = escapeFormDataName(path.basename(field.value));
          parts.push(
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${mimeTypeForPath(field.value)}\r\n\r\n`,
            ),
          );
          parts.push(fileBuf);
          parts.push(Buffer.from('\r\n'));
        }
      }
      parts.push(Buffer.from(`--${boundary}--\r\n`));
      return {
        body: Buffer.concat(parts),
        contentType: `multipart/form-data; boundary=${boundary}`,
      };
    }
    case 'urlencoded':
      return {
        body: body.content,
        contentType: 'application/x-www-form-urlencoded',
      };
    case 'binary': {
      if (!body.filePath) {
        throw new Error('No file selected for the binary body.');
      }
      if (!fs.existsSync(body.filePath)) {
        throw new Error(`File not found: ${body.filePath}`);
      }
      // Read into memory rather than streaming: a stream body can't be
      // replayed, so undici would silently stop following redirects, and a
      // Buffer lets it send a proper Content-Length.
      return {
        body: fs.readFileSync(body.filePath),
        contentType: mimeTypeForPath(body.filePath),
      };
    }
    case 'graphql': {
      // GraphQL is just HTTP under the hood — POST a JSON envelope with
      // `query`, optional `variables`, optional `operationName`.
      let vars: unknown = undefined;
      const raw = (body as { variables?: string }).variables ?? '';
      if (raw.trim()) {
        try {
          vars = JSON.parse(raw);
        } catch {
          throw new Error('GraphQL variables must be valid JSON.');
        }
      }
      const payload: Record<string, unknown> = {
        query: (body as { query?: string }).query ?? '',
      };
      if (vars !== undefined) payload.variables = vars;
      if ((body as { operationName?: string }).operationName) {
        payload.operationName = (body as { operationName?: string }).operationName;
      }
      return { body: JSON.stringify(payload), contentType: 'application/json' };
    }
  }
}

async function consumeBody(stream: Readable): Promise<{
  bodyBuffer: Buffer | null;
  bodyTempFile: string | null;
  bodySize: number;
}> {
  const chunks: Buffer[] = [];
  let total = 0;
  let exceededLimit = false;
  let tempFileStream: fs.WriteStream | null = null;
  let tempFilePath: string | null = null;

  for await (const raw of stream) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as string);
    total += chunk.length;

    if (!exceededLimit && total > RESPONSE_BODY_MAX_BYTES) {
      // Switch to tempfile mode: flush what we have plus this chunk to disk.
      exceededLimit = true;
      tempFilePath = newTempResponsePath();
      tempFileStream = fs.createWriteStream(tempFilePath);
      for (const c of chunks) tempFileStream.write(c);
      chunks.length = 0;
      tempFileStream.write(chunk);
    } else if (exceededLimit) {
      tempFileStream!.write(chunk);
    } else {
      chunks.push(chunk);
    }
  }

  if (tempFileStream) {
    await new Promise<void>((resolve, reject) => {
      tempFileStream!.end((err: Error | null | undefined) => (err ? reject(err) : resolve()));
    });
    return { bodyBuffer: null, bodyTempFile: tempFilePath, bodySize: total };
  }
  // One copy into an exact-size Buffer; the chunk list is dropped right after.
  return { bodyBuffer: Buffer.concat(chunks, total), bodyTempFile: null, bodySize: total };
}

type CapturedBody = {
  bodyBuffer: Buffer | null;
  bodyTempFile: string | null;
  bodySize: number;
};

/**
 * Parse a Content-Encoding header into the list of codings that must be
 * undone, in the order they must be applied (reverse of header order —
 * `Content-Encoding: gzip, br` means br was applied last, so decode br first).
 * Unknown / identity codings are dropped; if any unsupported coding is present
 * we return null so the caller leaves the body untouched.
 */
function parseContentEncoding(header: string | null): string[] | null {
  if (!header) return [];
  const codings = header
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c && c !== 'identity');
  for (const c of codings) {
    if (c !== 'gzip' && c !== 'x-gzip' && c !== 'deflate' && c !== 'br') return null;
  }
  return codings.reverse();
}

// Tolerate truncated streams (server closed early / cut-off download) the
// way browsers do: flush what decoded instead of throwing on a missing
// trailer, so the user still sees the readable prefix.
const ZLIB_OPTS: zlib.ZlibOptions = { finishFlush: zlib.constants.Z_SYNC_FLUSH };
const BROTLI_OPTS: zlib.BrotliOptions = { finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH };

function makeDecoder(
  coding: string,
  rawDeflate = false,
): zlib.Gunzip | zlib.Inflate | zlib.InflateRaw | zlib.BrotliDecompress {
  switch (coding) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip(ZLIB_OPTS);
    case 'deflate':
      return rawDeflate ? zlib.createInflateRaw(ZLIB_OPTS) : zlib.createInflate(ZLIB_OPTS);
    case 'br':
      return zlib.createBrotliDecompress(BROTLI_OPTS);
    default:
      throw new Error(`Unsupported content-encoding: ${coding}`);
  }
}

function decodeBufferSync(buf: Buffer, coding: string): Buffer {
  switch (coding) {
    case 'gzip':
    case 'x-gzip':
      return zlib.gunzipSync(buf, ZLIB_OPTS);
    case 'deflate':
      // Some servers send raw DEFLATE without the zlib wrapper; try both.
      try {
        return zlib.inflateSync(buf, ZLIB_OPTS);
      } catch {
        return zlib.inflateRawSync(buf, ZLIB_OPTS);
      }
    case 'br':
      return zlib.brotliDecompressSync(buf, BROTLI_OPTS);
    default:
      throw new Error(`Unsupported content-encoding: ${coding}`);
  }
}

/** Stream-decode a spilled body file through the coding chain into a new temp file. */
async function decodeFile(inPath: string, codings: string[], rawDeflate: boolean): Promise<string> {
  const outPath = newTempResponsePath();
  try {
    const transforms = codings.map((c) => makeDecoder(c, rawDeflate));
    await pipeline([fs.createReadStream(inPath), ...transforms, fs.createWriteStream(outPath)]);
    return outPath;
  } catch (err) {
    try {
      fs.unlinkSync(outPath);
    } catch {
      /* best effort */
    }
    throw err;
  }
}

/**
 * Undo Content-Encoding on a captured body. On any failure (truncated
 * stream, server lying about the encoding, …) the original bytes are
 * returned so the user still sees *something* rather than an error.
 */
async function decodeBody(raw: CapturedBody, contentEncoding: string | null): Promise<CapturedBody> {
  const codings = parseContentEncoding(contentEncoding);
  if (!codings || codings.length === 0) return raw;

  // Empty bodies (204, HEAD, …) carry nothing to decode.
  if (raw.bodySize === 0) return raw;

  try {
    if (raw.bodyBuffer) {
      let out = raw.bodyBuffer;
      for (const c of codings) out = decodeBufferSync(out, c);
      // Decompressed payload may exceed the in-memory cap; spill to disk so
      // neither main's cache nor the renderer holds a huge body.
      if (out.length > RESPONSE_BODY_MAX_BYTES) {
        const tempFilePath = newTempResponsePath();
        fs.writeFileSync(tempFilePath, out);
        return { bodyBuffer: null, bodyTempFile: tempFilePath, bodySize: out.length };
      }
      return { bodyBuffer: out, bodyTempFile: null, bodySize: out.length };
    }

    if (raw.bodyTempFile) {
      let outPath: string;
      try {
        outPath = await decodeFile(raw.bodyTempFile, codings, false);
      } catch (err) {
        // Same raw-DEFLATE fallback as the in-memory path.
        if (!codings.includes('deflate')) throw err;
        outPath = await decodeFile(raw.bodyTempFile, codings, true);
      }
      const size = fs.statSync(outPath).size;
      try {
        fs.unlinkSync(raw.bodyTempFile);
      } catch {
        /* best effort */
      }
      return { bodyBuffer: null, bodyTempFile: outPath, bodySize: size };
    }
  } catch (err) {
    console.warn(`[http] failed to decode content-encoding "${contentEncoding}", returning raw bytes:`, err);
  }
  return raw;
}

function tempResponsesDir(): string {
  return host.tempDir();
}

/** True only for files this engine spilled into its own temp-responses dir. */
export function isTempResponsePath(p: string): boolean {
  const dir = fs.realpathSync(tempResponsesDir());
  const real = fs.realpathSync(p);
  return path.dirname(real) === dir && /^response-[\w.-]+\.bin$/.test(path.basename(real));
}

function newTempResponsePath(): string {
  const tempDir = tempResponsesDir();
  fs.mkdirSync(tempDir, { recursive: true });
  return path.join(tempDir, `response-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
}

function pickHeader(headers: [string, string][], name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers.find(([k]) => k.toLowerCase() === lower)?.[1];
}

function headerHas(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

// Headers undici refuses (or recomputes itself) — see undici's processHeader.
const FORBIDDEN_REQUEST_HEADERS = new Set([
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'expect',
]);

/**
 * Postman-style leniency: trim whitespace and default to http:// when the
 * user typed `localhost:3000/x` or `example.com` without a scheme.
 */
function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

/** Per WHATWG multipart/form-data serialization: escape quotes and newlines in names. */
function escapeFormDataName(name: string): string {
  return name.replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/"/g, '%22');
}

const EXT_MIME: Record<string, string> = {
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  js: 'application/javascript',
  css: 'text/css',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  wasm: 'application/wasm',
};

function mimeTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return EXT_MIME[ext] ?? 'application/octet-stream';
}

/**
 * Resolve an auto-header value. Static values pass through; the sentinel
 * `<auto>` is computed per-header name (Host from URL, Chita-Token = UUID).
 * Returns null to suppress (e.g. Host with unparseable URL).
 */
function resolveAutoValue(name: string, template: string, url: string): string | null {
  if (template !== '<auto>') return template;
  const lower = name.toLowerCase();
  if (lower === 'host') {
    try {
      const u = new URL(url);
      return u.host; // host == hostname[:port]
    } catch {
      return null;
    }
  }
  if (lower === 'volt-token') return randomUUID();
  // Unknown <auto> placeholder — leave it as a fresh uuid as a useful default
  // rather than failing the request.
  return randomUUID();
}

function classifyError(err: unknown): { code: string; message: string } {
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return { code: 'REQUEST_TIMEOUT', message: 'The request timed out.' };
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return { code: 'REQUEST_CANCELLED', message: 'The request was cancelled.' };
  }
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'UND_ERR_ABORTED') {
      return { code: 'REQUEST_CANCELLED', message: 'The request was cancelled.' };
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return { code, message: 'DNS lookup failed — host not found.' };
    }
    if (code === 'ECONNREFUSED') {
      return { code, message: 'Connection refused.' };
    }
    if (code === 'ECONNRESET') {
      return { code, message: 'Connection reset by remote host.' };
    }
    if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
      return { code, message: 'Connection timed out — the host did not respond.' };
    }
    if (code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
      return { code, message: 'The server stopped responding mid-request.' };
    }
    if (code === 'ERR_INVALID_URL' || /invalid url/i.test(err.message)) {
      return { code: 'INVALID_URL', message: `Invalid URL: ${err.message}` };
    }
    if (
      code &&
      (code.startsWith('CERT_') ||
        code.startsWith('ERR_TLS_') ||
        code.startsWith('UNABLE_TO_') ||
        code.startsWith('SELF_SIGNED') ||
        code.startsWith('DEPTH_ZERO') ||
        code === 'ERR_SSL_WRONG_VERSION_NUMBER' ||
        code === 'EPROTO')
    ) {
      return {
        code,
        message: `TLS error: ${err.message}. Turn off "Verify TLS certificates" in the request Settings tab to send anyway.`,
      };
    }
    return { code: code ?? 'REQUEST_FAILED', message: err.message };
  }
  return { code: 'REQUEST_FAILED', message: String(err) };
}
