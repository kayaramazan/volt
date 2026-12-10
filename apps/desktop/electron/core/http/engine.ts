// Desktop wiring of the HTTP engine: default headers come from the local
// database, large bodies spill into the userData folder, and the proxy and
// cookie jar follow Settings → Network. The engine itself
// (http/engine-core.ts) has no Electron or database imports, so the CLI sends
// requests through the same code.

import { app } from 'electron';
import path from 'node:path';

import { getAutoHeaders } from '../db/queries';

import { setEngineHost } from './engine-core';
import { cookieJar, proxyFor } from './network';

setEngineHost({
  autoHeaders: getAutoHeaders,
  tempDir: () => path.join(app.getPath('userData'), 'temp-responses'),
  proxyFor,
  cookieJar,
});

export * from './engine-core';
