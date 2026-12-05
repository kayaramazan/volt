// Notarizes and staples Volt.app. Called from scripts/after-sign.cjs AFTER the
// widget is embedded: electron-builder's own notarization runs before the
// afterSign hook, and re-sealing the bundle afterwards would leave the app with
// a signature Apple never saw. That is why package.json sets mac.notarize=false.
//
// Runs only when all of APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID
// are set and the app is signed with a "Developer ID Application" identity, so
// local builds with an Apple Development cert skip it with a note.
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

exports.default = async function notarize(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
  if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID) {
    console.warn('  • notarize: APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID not set; skipping notarization');
    return;
  }
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const sig = spawnSync('codesign', ['-dvv', appPath], { encoding: 'utf8' });
  const identity = /Authority=(.+)/.exec(`${sig.stdout}${sig.stderr}`)?.[1]?.trim() ?? '';
  if (!identity.startsWith('Developer ID Application')) {
    console.warn(`  • notarize: app is signed with "${identity || 'nothing'}", not a Developer ID Application cert; skipping`);
    return;
  }

  const zip = path.join(os.tmpdir(), `volt-notarize-${process.pid}-${Date.now()}.zip`);
  try {
    run('ditto', ['-c', '-k', '--keepParent', appPath, zip]);
    console.log('  • notarize: submitting to Apple (usually a few minutes)…');
    const creds = ['--apple-id', APPLE_ID, '--password', APPLE_APP_SPECIFIC_PASSWORD, '--team-id', APPLE_TEAM_ID];
    let result;
    try {
      result = JSON.parse(run('xcrun', ['notarytool', 'submit', zip, ...creds, '--wait', '--output-format', 'json']));
    } catch (e) {
      // notarytool exits non-zero on Invalid; its JSON is still on stdout.
      result = JSON.parse(e.stdout || '{}');
      if (!result.id) throw e;
    }
    if (result.status !== 'Accepted') {
      let log = '';
      try {
        log = run('xcrun', ['notarytool', 'log', result.id, ...creds]);
      } catch {
        /* the log is a nice-to-have */
      }
      throw new Error(`Notarization ${result.status ?? 'failed'} (submission ${result.id}).\n${log}`);
    }
    run('xcrun', ['stapler', 'staple', appPath]);
    console.log(`  • notarize: accepted and stapled (submission ${result.id})`);
  } finally {
    fs.rmSync(zip, { force: true });
  }
};
