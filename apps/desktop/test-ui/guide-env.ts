import os from 'node:os';
import path from 'node:path';

process.env.F2_SCRATCH ??= path.join(os.tmpdir(), 'volt-guide');
