// A drawn stand-in for the app's main window. Replace with real screenshots
// (light and dark) once they are captured from a release build.

const methodColor = {
  GET: 'text-success',
  POST: 'text-accent',
  PUT: 'text-info',
  DEL: 'text-error',
} as const;

const requests: ReadonlyArray<{ method: keyof typeof methodColor; name: string; active?: boolean }> = [
  { method: 'GET', name: 'List invoices', active: true },
  { method: 'POST', name: 'Create invoice' },
  { method: 'PUT', name: 'Update customer' },
  { method: 'DEL', name: 'Void invoice' },
];

function K({ children }: { children: string }) {
  return <span className="text-info">&quot;{children}&quot;</span>;
}
function S({ children }: { children: string }) {
  return <span className="text-success">&quot;{children}&quot;</span>;
}
function N({ children }: { children: string }) {
  return <span className="text-violet">{children}</span>;
}

export function AppWindow() {
  return (
    <div
      role="img"
      aria-label="The Volt window: a collection in the sidebar, a GET request to list invoices, and its JSON response returned in 42 milliseconds."
      className="w-full max-w-[1080px] overflow-x-auto rounded-[14px] border border-border bg-bg-elevated text-left shadow-[0_40px_120px_rgba(0,0,0,0.6)]"
    >
      <div aria-hidden="true" className="min-w-[860px]">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="h-3 w-3 rounded-full bg-neutral-700" />
          <span className="h-3 w-3 rounded-full bg-neutral-700" />
          <span className="h-3 w-3 rounded-full bg-neutral-700" />
          <span className="flex-grow text-center text-[13px] text-text-muted">Billing API · staging</span>
        </div>
        <div className="flex">
          <div className="flex w-[220px] shrink-0 flex-col gap-1 border-r border-border px-2.5 py-3.5 text-[13px]">
            <div className="px-2 py-1 text-[11px] uppercase tracking-widest text-text-muted">Collections</div>
            <div className="px-2 py-1.5 font-medium">Billing API</div>
            {requests.map((r) => (
              <div
                key={r.name}
                className={`flex gap-2 rounded-md py-1.5 pl-5 pr-2 ${r.active ? 'bg-border' : 'text-text-muted'}`}
              >
                <span className={`w-[34px] font-mono text-[11px] ${methodColor[r.method]}`}>{r.method}</span>
                <span>{r.name}</span>
              </div>
            ))}
            <div className="mt-1.5 px-2 py-1.5 text-text-muted">Auth</div>
            <div className="px-2 py-1.5 text-text-muted">Webhooks</div>
          </div>
          <div className="flex min-w-0 flex-grow flex-col gap-3.5 p-4">
            <div className="flex items-center gap-2.5">
              <div className="flex flex-grow items-center gap-3 rounded-lg border border-border bg-bg px-3 py-2.5 font-mono text-[13px]">
                <span className="font-medium text-success">GET</span>
                <span>
                  <span className="text-accent">{'{{baseUrl}}'}</span>/v1/invoices?status=open&amp;limit=20
                </span>
              </div>
              <div className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-bg">Send</div>
            </div>
            <div className="flex gap-5 border-b border-border pb-2.5 text-[13px] text-text-muted">
              <span>Params</span>
              <span>Headers</span>
              <span>Auth</span>
              <span>Body</span>
              <span>Scripts</span>
              <span className="flex-grow" />
              <span className="font-mono text-success">200 OK</span>
              <span className="font-mono">42 ms</span>
              <span className="font-mono">1.8 KB</span>
            </div>
            <pre className="m-0 overflow-hidden font-mono text-[13px] leading-[1.7] text-text-muted">
              {'{\n  '}
              <K>data</K>
              {': [\n    {\n      '}
              <K>id</K>: <S>inv_8fK2a</S>
              {',\n      '}
              <K>customer</K>: <S>cus_31Qd</S>
              {',\n      '}
              <K>amount_due</K>: <N>12900</N>
              {',\n      '}
              <K>currency</K>: <S>usd</S>
              {',\n      '}
              <K>status</K>: <S>open</S>
              {'\n    }\n  ],\n  '}
              <K>has_more</K>: <N>false</N>
              {'\n}'}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
