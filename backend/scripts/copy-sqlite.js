// Copies everything from the old SQLite version into the new database, once.
// Usage: node --env-file-if-exists=.env backend/scripts/copy-sqlite.js data/backups/sqlite-version/data
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { get, run, tx, close } from '../db.js';

const dir = process.argv[2];
if (!dir) { console.error('Say which folder holds billit.db'); process.exit(1); }
const old = new DatabaseSync(path.join(dir, 'billit.db'), { readOnly: true });
const uploads = path.join(dir, 'uploads');

try {
  if ((await get('SELECT COUNT(*) AS n FROM shops')).n) throw new Error('The new database already has shops, so nothing was copied.');
  await tx(async () => {
    for (const t of ['shops', 'items', 'orders', 'counters', 'reports', 'log']) {      // people log in again, so sessions are left out
      const rows = old.prepare(`SELECT * FROM ${t}`).all();
      for (const r of rows) {
        const cols = Object.keys(r);
        await run(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...Object.values(r));
      }
      if (t !== 'counters') await get(`SELECT setval(pg_get_serial_sequence('${t}','id'), GREATEST((SELECT MAX(id) FROM ${t}), 1))`);
      console.log(`${t}: ${rows.length}`);
    }
    const photos = fs.existsSync(uploads) ? fs.readdirSync(uploads).filter(f => f.endsWith('.jpg')) : [];
    for (const f of photos) await run('INSERT INTO photos VALUES (?,?)', f, fs.readFileSync(path.join(uploads, f)));
    console.log(`photos: ${photos.length}`);
  });
  console.log('Done');
} catch (e) { console.error('Stopped, nothing changed:', e.message); process.exitCode = 1; }
await close();
