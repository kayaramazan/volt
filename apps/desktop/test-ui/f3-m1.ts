import { connect, sleep, shot } from './f3-lib';
import { openFolderMenu, menuItems, dlgText } from './f3-mlib';
(async () => { const a = await connect('A'); const p = a.page;
  console.log('ok', await openFolderMenu(p)); console.log(await menuItems(p)); await shot(p, 'm1-menu');
  await a.browser.close(); })();
