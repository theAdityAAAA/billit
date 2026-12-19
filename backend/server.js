// Runs Billit on a computer or a normal host. Vercel uses api/index.js instead.
import http from 'node:http';
import path from 'node:path';
import { handler } from './app.js';
import { get, close, DATA_DIR } from './db.js';

try { await get('SELECT 1 AS ok'); }
catch (e) { console.error(`Could not open the database: ${e.message}`); process.exit(1); }

const server = http.createServer(handler).listen(Number(process.env.PORT || 3000), () => {
  const online = !!process.env.DATABASE_URL;
  console.log(`Billit is running: http://localhost:${server.address().port}`);
  console.log(`Database: ${online ? 'online (DATABASE_URL)' : `on this computer, in ${path.join(DATA_DIR, 'pg')}`}`);
  if (online && !process.env.ADMIN_PASSWORD) console.log('Admin login is off. Set ADMIN_PASSWORD to turn it on.');
});
// Drop connections that are kept open by sending very slowly.
server.headersTimeout = 15_000;
server.requestTimeout = 120_000;
server.maxConnections = 2000;
for (const s of ['SIGINT', 'SIGTERM']) {
  process.on(s, () => { server.close(); server.closeAllConnections(); close().finally(() => process.exit(0)); });
}
