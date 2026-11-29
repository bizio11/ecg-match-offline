// TEST-ONLY: renders a synthetic photo-like ECG strip (pink grid, shadow, label) to PNG
// for manual/browser testing of the acquisition pipeline. Never used as database content.
// usage: node scripts/make-test-strip.mjs <out.png>
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const PXMM = 9, SPEED = 25, GAIN = 10, DUR = 10;
const g = (t, mu, s, a) => a * Math.exp(-0.5 * ((t - mu) / s) ** 2);
const beat = (t) => g(t, -0.14, 0.022, 0.15) + g(t, -0.028, 0.008, -0.1) + g(t, 0, 0.01, 1.2) + g(t, 0.03, 0.009, -0.25) + g(t, 0.3, 0.05, 0.3)
  + 0.22 / (1 + Math.exp(-(t - 0.045) / 0.004)) / (1 + Math.exp((t - 0.3) / 0.03));
const w = DUR * SPEED * PXMM, h = 45 * PXMM, y0 = h * 0.62;
const rr = 60 / 78; const beats = []; for (let t = 0.5; t < DUR - 0.5; t += rr) beats.push(t);
const v = (t) => beats.reduce((s, b) => (Math.abs(t - b) < 0.7 ? s + beat(t - b) : s), 0);
const img = Buffer.alloc(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  let c = [252, 250, 246];
  if (x % PXMM === 0 || y % PXMM === 0) c = [246, 198, 198];
  if (x % (5 * PXMM) <= 1 || y % (5 * PXMM) <= 1) c = [228, 124, 124];
  const o = (y * w + x) * 4; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; img[o + 3] = 255;
}
const yAt = (x) => y0 - v(x / (PXMM * SPEED)) * GAIN * PXMM;
for (let x = 0; x < w - 1; x++) {
  const a = yAt(x), b = yAt(x + 1);
  for (let y = Math.floor(Math.min(a, b) - 1); y <= Math.ceil(Math.max(a, b) + 1); y++) if (y >= 0 && y < h) { const o = (y * w + x) * 4; img[o] = img[o + 1] = img[o + 2] = 25; }
}
for (let y = 12; y < 44; y++) for (const x0 of [36, 50]) for (let x = x0; x < x0 + 7; x++) { const o = (y * w + x) * 4; img[o] = img[o + 1] = img[o + 2] = 15; }
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const s = 0.55 + 0.45 * (x / w) - 0.2 * Math.exp(-(((x - w * 0.3) / (w * 0.12)) ** 2 + ((y - h * 0.5) / (h * 0.6)) ** 2));
  const o = (y * w + x) * 4; for (let c = 0; c < 3; c++) img[o + c] *= s;
}
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) img.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
writeFileSync(process.argv[2] ?? 'test-strip.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(`written ${w}x${h} (${PXMM} px/mm, HR 78, ST +0.22 mV)`);
