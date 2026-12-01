import { connect } from './f1-lib';
import { execSync } from 'node:child_process';
(async () => { const out = execSync("ps -A -o pid=,pcpu=,command= | grep -i 'electron' | grep -E 'remote-debugging-port=940' | head -3").toString(); console.log(out); })();
