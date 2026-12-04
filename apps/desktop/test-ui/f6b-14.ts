import './f6b-lib';
import { connect, volt } from './f6b-lib';
(async () => { for (const w of ['A','B'] as const) { const { page, browser } = await connect(w); const l: any = (await volt(page, 'workspace:list')).v; console.log(w, [...(l.team ?? []), ...(l.personal ? [l.personal] : [])].map((x: any) => `${x.name} dirty=${x.dirty} role=${x.role} ro=${x.readOnly ?? ''}`)); await browser.close(); } process.exit(0); })();
