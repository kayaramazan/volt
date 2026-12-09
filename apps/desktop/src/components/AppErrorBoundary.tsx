// Last line of defence for render errors. Without it React unmounts the whole
// tree on an uncaught render error and the window goes black. The error is
// also written to the console, which main records in logs/chita.log.

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
  componentStack: string;
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, componentStack: '' };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const componentStack = info.componentStack ?? '';
    this.setState({ componentStack });
    console.error(`[render-crash] ${error?.stack ?? String(error)}\nComponent stack:${componentStack}`);
  }

  private details(): string {
    const { error, componentStack } = this.state;
    return `${error?.stack ?? String(error)}\n\nComponent stack:${componentStack}`;
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="titlebar flex h-full items-center justify-center bg-bg p-8 text-text">
        <div className="flex w-full max-w-xl flex-col gap-4">
          <div>
            <h1 className="text-base font-semibold">Something went wrong</h1>
            <p className="mt-1 text-13 text-text-muted">
              Chita hit an unexpected error while drawing this screen. Your data is safe. Reload to continue.
            </p>
          </div>
          <pre className="selectable max-h-64 overflow-auto rounded-md border border-border bg-bg-elevated p-3 font-mono text-xs text-text-muted">
            {error.message || String(error)}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md bg-accent px-3 py-1.5 text-13 font-medium text-white hover:bg-accent/90"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(this.details())}
              className="rounded-md border border-border px-3 py-1.5 text-13 text-text hover:bg-bg-elevated"
            >
              Copy details
            </button>
          </div>
        </div>
      </div>
    );
  }
}
