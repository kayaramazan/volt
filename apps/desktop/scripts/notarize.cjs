// Notarizes and staples Chita.app. Called from scripts/after-sign.cjs AFTER the
// widget is embedded: electron-builder's own notarization runs before the
// afterSign hook, and re-sealing the bundle afterwards would leave the app with
// a signature Apple never saw. That is why package.json sets mac.notarize=false.
//
// Credentials, either:
//   - App Store Connect API key: APPLE_API_KEY (path to the .p8, or its
//     contents), APPLE_API_KEY_ID, and APPLE_API_ISSUER for team keys; or
//   - Apple ID: APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID.
// Runs only when one set is complete and the app is signed with a "Developer
// ID Application" identity, so local builds with an Apple Development cert
// skip it with a note.
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

exports.default = async function notarize(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const env = process.env;
  const useApiKey = Boolean(env.APPLE_API_KEY && env.APPLE_API_KEY_ID);
  const useAppleId = Boolean(env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID);
  if (!useApiKey && !useAppleId) {
    console.warn('  • notarize: no APPLE_API_KEY/APPLE_API_KEY_ID or APPLE_ID/APPLE_APP_SPECIFIC_PASSWORD/APPLE_TEAM_ID; skipping notarization');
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
  let keyFile = null; // temp copy when APPLE_API_KEY holds the key itself
  try {
    run('ditto', ['-c', '-k', '--keepParent', appPath, zip]);
    console.log('  • notarize: submitting to Apple (usually a few minutes)…');
    let creds;
    if (useApiKey) {
      let keyPath = env.APPLE_API_KEY;
      if (keyPath.includes('BEGIN PRIVATE KEY')) {
        keyFile = path.join(os.tmpdir(), `volt-notarize-${process.pid}.p8`);
        fs.writeFileSync(keyFile, keyPath, { mode: 0o600 });
        keyPath = keyFile;
      }
      // Team keys need the issuer; individual keys (ApiKey_*.p8) have none.
      creds = ['--key', keyPath, '--key-id', env.APPLE_API_KEY_ID];
      if (env.APPLE_API_ISSUER) creds.push('--issuer', env.APPLE_API_ISSUER);
    } else {
      creds = ['--apple-id', env.APPLE_ID, '--password', env.APPLE_APP_SPECIFIC_PASSWORD, '--team-id', env.APPLE_TEAM_ID];
    }
    let result;
    try {
      result = JSON.parse(run('xcrun', ['notarytool', 'submit', zip, ...creds, '--wait', '--output-format', 'json']));
    } catch (e) {
      // notarytool exits non-zero on Invalid; its JSON is still on stdout.
      try {
        result = JSON.parse(e.stdout || '{}');
      } catch {
        result = {};
      }
      // No submission id: notarytool failed before uploading (bad key, network).
      if (!result.id) throw new Error(`notarytool submit failed:\n${e.stderr || ''}${e.stdout || ''}`);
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
    if (keyFile) fs.rmSync(keyFile, { force: true });
  }
};
