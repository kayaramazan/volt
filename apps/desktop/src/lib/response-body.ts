// Renderer side of "bodies live in main" (F0.5 P-02, MAX_CACHED_TABS = 1).
//
// `request:send` returns the display payload for the tab that sent it. The
// store keeps metadata only, so the payload is parked here in ONE slot until
// the response viewer takes it; any other tab reloads its body from main via
// `response:getBody`. Taking the payload clears the slot, so the renderer holds
// at most the displayed body (plus, briefly, one unclaimed payload).

import type { ResponseBodyPayload } from '@volt/shared';

let slot: { responseId: string; body: ResponseBodyPayload } | null = null;

/** Park the payload of a fresh response (replaces any unclaimed one). */
export function stashDisplayBody(responseId: string, body: ResponseBodyPayload): void {
  slot = { responseId, body };
}

/** Take the parked payload for this response, if it is the one parked. */
export function takeDisplayBody(responseId: string): ResponseBodyPayload | null {
  if (!slot || slot.responseId !== responseId) return null;
  const { body } = slot;
  slot = null;
  return body;
}

/** For tests. */
export function peekDisplayBodyId(): string | null {
  return slot?.responseId ?? null;
}

type ReleaseApi = (input: { responseId?: string; all?: boolean }) => Promise<unknown>;

// Read window.volt lazily so this module (and drafts.ts) import cleanly in
// unit tests that have no preload bridge.
function releaseApi(): ReleaseApi | null {
  const api = (globalThis as { volt?: Record<string, unknown> }).volt;
  const fn = api?.['response:release'];
  return typeof fn === 'function' ? (fn as ReleaseApi) : null;
}

/** Drop one response's body: the parked payload and main's cached Buffer. */
export function releaseResponseBody(responseId: string | null | undefined): void {
  if (!responseId) return;
  if (slot?.responseId === responseId) slot = null;
  void releaseApi()?.({ responseId })?.catch?.(() => {});
}

/** Drop every body (workspace switch). */
export function releaseAllResponseBodies(): void {
  slot = null;
  void releaseApi()?.({ all: true })?.catch?.(() => {});
}
