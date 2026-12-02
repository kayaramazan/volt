// Smoke test: launch, dismiss dialogs, screenshot the main screen and the
// Teams dialog (logged in) or the Settings dialog (logged out; Teams is only
// reachable from Settings when logged in).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, dismissDialogs, credentialsFromEnv, loginViaApp, isPackaged, resolveTarget } from './launcher';

async function main() {
  const outDir = process.env.VOLT_UI_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-shots-'));
  fs.mkdirSync(outDir, { recursive: true });
  const app = await launch();
  try {
    const { page } = app;
    await dismissDialogs(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outDir, 'main.png') });

    // Fresh data dir shows the welcome screen; skip it to reach the main UI.
    const skip = page.getByText('Skip and explore on my own');
    if (await skip.count()) {
      await skip.first().evaluate((el: HTMLElement) => el.click());
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(outDir, 'main-after-skip.png') });
    }

    const creds = credentialsFromEnv();
    const allowLogin = !isPackaged(resolveTarget()) || !!process.env.VOLT_ALLOW_PACKAGED_LOGIN;
    let loggedIn = false;
    if (creds && allowLogin) {
      loggedIn = await loginViaApp(page, creds);
      // Login went through IPC, not the login form, so the renderer's cached
      // auth status is stale; reload so it refetches.
      if (loggedIn) {
        await page.reload();
        await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0);
        await dismissDialogs(page);
      }
    }
    else if (creds) console.log('login skipped: packaged target (set VOLT_ALLOW_PACKAGED_LOGIN=1 for a build with keychain isolation)');

    await page.locator('button[title="Settings"]').evaluate((el: HTMLElement) => el.click());
    await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
    if (loggedIn) {
      await page.getByRole('button', { name: 'Manage teams' }).evaluate((el: HTMLElement) => el.click());
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(outDir, 'teams.png') });
    } else {
      console.log('not logged in: capturing Settings dialog as teams-entry screenshot');
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(outDir, 'settings.png') });
    }
    console.log(`screenshots: ${outDir}`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
