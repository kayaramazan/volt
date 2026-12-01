// Remembers that the last sign-out was a server-side session expiry, so the
// sign-in screen can say why. Plain module state: no listeners, no timers.
let expired = false;

export function markSessionExpired() {
  expired = true;
}

export function isSessionExpired() {
  return expired;
}

export function clearSessionExpired() {
  expired = false;
}
