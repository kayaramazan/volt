import './f5-lib';
import { connect, volt, sleep, seed } from './f5-lib';
import fs from 'node:fs';
(async () => { const { page, browser } = await connect('B'); const ws = JSON.parse(fs.readFileSync(process.env.F2_SCRATCH + '/seed.json', 'utf8')).ws;
  const e: any = (await volt(page, 'env:create', { workspaceId: ws, name: 'Prod' })).v;
  console.log(JSON.stringify(await volt(page, 'env:update', { id: e.id, variables: [{ id: 'v1', key: 'apiToken', value: 'sup3rS3cretToken99', enabled: true, secret: true }] })).slice(0, 300));
  await browser.close(); process.exit(0); })();
