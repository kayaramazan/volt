import './f4-env';
import { connect, shot, sleep, lastEdited, clickLeaf, dialogText, rows, openPanelFromLine, closeAll, clickIn, evalp } from './f4-lib';
(async () => {
  const A = await connect('A'), B = await connect('B');
  await clickLeaf(A.page, 'Get invoice'); await sleep(800);
  console.log('A line', await lastEdited(A.page)); await shot(A.page, 't1-a-own-line');
  await openPanelFromLine(B.page); console.log('B panel:', (await dialogText(B.page)).replace(/\n+/g, ' | ')); await shot(B.page, 't1-b-panel-create');
  console.log(await rows(B.page));
  await clickIn(B.page, '[role=dialog] li > button', '.'); await sleep(1000); console.log('expanded:', (await dialogText(B.page)).replace(/\n+/g, ' | ')); await shot(B.page, 't1-b-panel-create-expanded');
  await closeAll(B.page); console.log('focus after close', await evalp(B.page, `document.activeElement?.innerText?.slice(0,40)`));
  process.exit(0); })();
