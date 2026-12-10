// Settings → Network: proxy and cookie jar. Both are per device.

import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { PaneHeading } from '@/components/modals/PaneLayout';
import { cn } from '@/lib/util';
import { voltApi } from '@/lib/volt-api';
import { confirmDialog } from '@/stores/confirm';

type Network = Awaited<ReturnType<(typeof voltApi)['network:get']>>;
type Cookie = Awaited<ReturnType<(typeof voltApi)['cookies:list']>>[number];
type Mode = Network['proxy']['mode'];

const FIELD =
  'h-8 w-full rounded-md border border-border bg-bg px-2.5 text-13 text-text outline-none placeholder:text-text-muted/70 focus:border-accent/70 focus:ring-1 focus:ring-accent/30';

const MODES: Array<{ id: Mode; label: string; sub: string }> = [
  { id: 'system', label: 'Use the system proxy', sub: 'Follows the proxy settings of this computer, including its exceptions.' },
  { id: 'custom', label: 'Custom proxy', sub: 'Send requests through the proxy you enter below.' },
  { id: 'off', label: 'No proxy', sub: 'Always connect directly.' },
];

export function NetworkSection({ open }: { open: boolean }) {
  const [saved, setSaved] = useState<Network | null>(null);
  const [mode, setMode] = useState<Mode>('system');
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [removePassword, setRemovePassword] = useState(false);
  const [bypass, setBypass] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [cookies, setCookies] = useState<Cookie[]>([]);

  const apply = (n: Network) => {
    setSaved(n);
    setMode(n.proxy.mode);
    setUrl(n.proxy.url);
    setUsername(n.proxy.username);
    setBypass(n.proxy.bypass);
    setPassword('');
    setRemovePassword(false);
  };
  const loadCookies = () => void voltApi['cookies:list']({}).then(setCookies).catch(() => setCookies([]));

  useEffect(() => {
    if (!open) return;
    setError(null);
    setJustSaved(false);
    void voltApi['network:get']({}).then(apply);
    loadCookies();
  }, [open]);

  const dirty =
    !!saved &&
    (mode !== saved.proxy.mode ||
      url !== saved.proxy.url ||
      username !== saved.proxy.username ||
      bypass !== saved.proxy.bypass ||
      password !== '' ||
      removePassword);

  async function save(next: { cookiesEnabled?: boolean } = {}) {
    if (!saved) return;
    setError(null);
    const r = await voltApi['network:set']({
      proxy: {
        mode,
        url,
        username,
        bypass,
        ...(password ? { password } : removePassword ? { password: null } : {}),
      },
      cookiesEnabled: next.cookiesEnabled ?? saved.cookiesEnabled,
    });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    apply(r.settings);
    setJustSaved(true);
  }

  /** The cookie switch saves at once, without touching unsaved proxy edits. */
  async function setCookiesEnabled(cookiesEnabled: boolean) {
    if (!saved) return;
    const r = await voltApi['network:set']({ proxy: { ...saved.proxy }, cookiesEnabled });
    if (r.ok) setSaved(r.settings);
  }

  const byDomain = useMemo(() => {
    const m = new Map<string, Cookie[]>();
    for (const c of cookies) m.set(c.domain, [...(m.get(c.domain) ?? []), c]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [cookies]);

  if (!saved) return null;

  return (
    <div className="space-y-6">
      <section>
        <PaneHeading>Proxy</PaneHeading>
        <div role="radiogroup" aria-label="Proxy" className="space-y-1.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => {
                setMode(m.id);
                setJustSaved(false);
              }}
              className={cn(
                'flex w-full items-start gap-2.5 rounded-md border px-3 py-2 text-left transition-colors',
                mode === m.id ? 'border-accent/60 bg-accent/5' : 'border-border hover:bg-bg-elevated/60',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full border',
                  mode === m.id ? 'border-accent' : 'border-text-muted/60',
                )}
              >
                {mode === m.id && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
              </span>
              <span>
                <span className="block text-13 text-text">{m.label}</span>
                <span className="block text-xs text-text-muted">{m.sub}</span>
              </span>
            </button>
          ))}
        </div>

        {mode === 'custom' && (
          <div className="mt-3 space-y-3">
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Proxy server</span>
              <input
                id="proxy-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="http://proxy.example.com:8080"
                spellCheck={false}
                className={cn(FIELD, 'font-mono')}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs text-text-muted">Username (optional)</span>
                <input id="proxy-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} className={FIELD} />
              </label>
              <label className="block">
                <span className="mb-1 flex items-center justify-between text-xs text-text-muted">
                  Password
                  {saved.proxy.hasPassword && !removePassword && !password && (
                    <button type="button" className="text-text-muted underline hover:text-text" onClick={() => setRemovePassword(true)}>
                      Remove
                    </button>
                  )}
                </span>
                <input
                  id="proxy-password"
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setRemovePassword(false);
                  }}
                  placeholder={saved.proxy.hasPassword && !removePassword ? 'Saved in the keychain' : ''}
                  autoComplete="new-password"
                  className={FIELD}
                />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Connect directly to</span>
              <input
                id="proxy-bypass"
                value={bypass}
                onChange={(e) => setBypass(e.target.value)}
                placeholder="localhost, 127.0.0.1, .internal.example.com"
                spellCheck={false}
                className={cn(FIELD, 'font-mono')}
              />
              <span className="mt-1 block text-[11px] text-text-muted">
                Hosts that skip the proxy, separated by commas. A domain also covers its sub-domains.
              </span>
            </label>
          </div>
        )}

        {error && <p className="mt-2 text-xs text-error">{error}</p>}
        <div className="mt-3 flex items-center gap-3">
          <Button size="sm" variant="primary" disabled={!dirty} onClick={() => void save()}>
            Save proxy settings
          </Button>
          {justSaved && !dirty && <span className="text-xs text-success">Saved. It applies to the next request.</span>}
        </div>
        <p className="mt-2 text-[11px] text-text-muted">
          The proxy is used for HTTP and GraphQL requests. gRPC, WebSocket and sync connect directly.
        </p>
      </section>

      <section>
        <PaneHeading>Cookies</PaneHeading>
        <label className="flex items-start gap-2 text-13 text-text">
          <input
            type="checkbox"
            className="mt-0.5 h-3.5 w-3.5 accent-accent"
            checked={saved.cookiesEnabled}
            onChange={(e) => void setCookiesEnabled(e.target.checked)}
          />
          <span>
            Keep cookies and send them with later requests
            <span className="block text-xs text-text-muted">
              Cookies a server sets are stored on this device and sent back to that server, like a browser does. They are never synced.
            </span>
          </span>
        </label>

        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-text-muted">
            {cookies.length === 0 ? 'No cookies stored.' : `${cookies.length} cookie${cookies.length === 1 ? '' : 's'} from ${byDomain.length} domain${byDomain.length === 1 ? '' : 's'}`}
          </span>
          {cookies.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const ok = await confirmDialog({
                  title: 'Clear all cookies?',
                  message: 'Servers that keep you signed in with a cookie will ask you to sign in again.',
                  confirmLabel: 'Clear cookies',
                  tone: 'danger',
                });
                if (!ok) return;
                await voltApi['cookies:clear']({});
                loadCookies();
              }}
            >
              Clear all
            </Button>
          )}
        </div>
        {byDomain.length > 0 && (
          <div className="mt-2 max-h-64 overflow-y-auto rounded-md border border-border" data-testid="cookie-list">
            {byDomain.map(([domain, list]) => (
              <div key={domain} className="border-b border-border/60 last:border-b-0">
                <div className="flex items-center justify-between bg-bg px-2.5 py-1">
                  <span className="truncate font-mono text-xs text-text">{domain}</span>
                  <button
                    type="button"
                    aria-label={`Remove cookies of ${domain}`}
                    className="rounded p-1 text-text-muted hover:bg-bg-elevated hover:text-error"
                    onClick={async () => {
                      await voltApi['cookies:delete']({ domain });
                      loadCookies();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                {list.map((c) => (
                  <div key={`${c.name}|${c.path}`} className="group flex items-center gap-2 px-2.5 py-1 text-xs">
                    <span className="w-32 flex-shrink-0 truncate font-mono text-text" title={c.name}>{c.name}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-text-muted" title={c.httpOnly ? undefined : c.value}>{c.value}</span>
                    <span className="flex-shrink-0 text-[11px] text-text-muted">
                      {c.path}
                      {c.secure ? ' · Secure' : ''}
                      {c.expiresAt === null ? ' · Session' : ` · until ${new Date(c.expiresAt).toLocaleDateString()}`}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove cookie ${c.name}`}
                      className="rounded p-1 text-text-muted opacity-0 hover:bg-bg-elevated hover:text-error focus:opacity-100 group-hover:opacity-100"
                      onClick={async () => {
                        await voltApi['cookies:delete']({ domain: c.domain, name: c.name, path: c.path });
                        loadCookies();
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
