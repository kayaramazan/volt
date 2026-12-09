// Desktop wiring of the HTTP engine: default headers come from the local
// database and large bodies spill into the userData folder. The engine itself
// (http/engine-core.ts) has no Electron or database imports, so the CLI sends
// requests through the same code.

import { app } from 'electron';
import path from 'node:path';

import { getAutoHeaders } from '../db/queries';

import { setEngineHost } from './engine-core';

setEngineHost({
  autoHeaders: getAutoHeaders,
  tempDir: () => path.join(app.getPath('userData'), 'temp-responses'),
});

export * from './engine-core';
