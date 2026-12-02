import { connect, st, volt } from './f3-lib';
(async () => { const a = await connect('A'); console.log(JSON.stringify((await volt(a.page, 'globals:get', { workspaceId: st().ws.id })).v)); await a.browser.close(); })();
