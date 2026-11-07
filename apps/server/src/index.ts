import { cfg } from './config.ts';
import { openDb } from './db.ts';
import { seedDefaults } from './connections.ts';
import { createApp } from './app.ts';
import { trace } from './trace.ts';
import { scimToken } from './scim/routes.ts';

const c = cfg();
openDb();
seedDefaults();
scimToken();

createApp().listen(c.port, () => {
  console.log(`TrustBench server listening on :${c.port} - open ${c.publicBaseUrl}`);
  trace({ protocol: 'admin', step: 'server.start', level: 'info', summary: `Lab server started (${c.publicBaseUrl})` });
});
