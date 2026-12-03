import './f8-env';
import { asUser, shot, sleep, text, closeAll, openSettings, volt, settingsPlanText, setTheme, opens } from './f8-lib';
(async () => {
  const { page: p } = await asUser('IND');
  console.log(await settingsPlanText(p)); console.log(await shot(p, 'a3-ind-free-light'));
  await setTheme(p, 'dark'); await openSettings(p); console.log(await shot(p, 'a3-ind-free-dark'));
  console.log(JSON.stringify((await volt(p, 'sync:status')).v?.plan));
  process.exit(0);
})();
