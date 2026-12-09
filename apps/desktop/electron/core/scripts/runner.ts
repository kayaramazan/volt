// Desktop wiring of the script sandbox: globals come from the local database
// and pm.sendRequest goes through the HTTP engine. The sandbox itself
// (scripts/sandbox.ts) has no Electron or database imports, so the CLI can
// run the same scripts.

import { deleteGlobal, getGlobal, listGlobals, setGlobal } from '../db/queries';
import { cancelRequest, executeRequest } from '../http/engine';

import { setScriptHost } from './sandbox';

setScriptHost({ getGlobal, setGlobal, deleteGlobal, listGlobals, executeRequest, cancelRequest });

export * from './sandbox';
