// Verifies the precache manifest size against conservative iOS Safari limits.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
const urls = [...new Set([...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]))];
let total = 0;
const rows = [];
for (const u of urls) {
  const p = join(dist, decodeURIComponent(u));
  if (!existsSync(p)) continue;
  const s = statSync(p).size; total += s; rows.push([u, s]);
}
rows.sort((a, b) => b[1] - a[1]);
console.log('\nPrecache: %d files, %s MB', rows.length, (total / 1e6).toFixed(2));
for (const [u, s] of rows.slice(0, 8)) console.log('  %s MB  %s', (s / 1e6).toFixed(2).padStart(6), u);
const hasDb = urls.some((u) => u.endsWith('ecg_db.json.gz'));
console.log(hasDb ? '  ✔ ecg_db.json.gz precached' : '  ⚠ ecg_db.json.gz NOT present: run db-builder/build_db.py first');
// iOS: home-screen web apps get a large quota (≈ up to 60% of free disk on iOS 17+),
// but older iOS versions evicted beyond ~50 MB. Stay well below that.
const LIMIT = 50e6;
if (total > LIMIT) { console.error(`✖ precache ${total} B exceeds ${LIMIT} B safety limit for iOS Safari`); process.exit(1); }
console.log(`  ✔ below the ${LIMIT / 1e6} MB iOS safety limit\n`);
