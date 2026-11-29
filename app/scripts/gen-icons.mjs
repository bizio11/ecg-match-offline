// Generates the PWA / Apple touch icons as PNG with no external dependency.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(out, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
// ECG trace (normalised coords 0..1)
const pts = [[0.08, 0.58], [0.3, 0.58], [0.36, 0.5], [0.41, 0.58], [0.46, 0.58], [0.5, 0.66], [0.55, 0.2],
  [0.6, 0.78], [0.64, 0.58], [0.72, 0.58], [0.79, 0.46], [0.85, 0.58], [0.92, 0.58]];
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function render(size, padFrac) {
  const buf = Buffer.alloc(size * size * 4);
  const s = 4; // supersampling
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < s; sy++) for (let sx = 0; sx < s; sx++) {
      const u = (x + (sx + 0.5) / s) / size, v = (y + (sy + 0.5) / s) / size;
      const uu = (u - padFrac) / (1 - 2 * padFrac), vv = (v - padFrac) / (1 - 2 * padFrac);
      let c = [11, 15, 20];
      const gs = 1 / 20; const gx = Math.abs(uu / gs - Math.round(uu / gs)), gy = Math.abs(vv / gs - Math.round(vv / gs));
      if (Math.min(gx, gy) < 0.06) c = Math.round(uu / gs) % 5 === 0 || Math.round(vv / gs) % 5 === 0 ? [70, 24, 30] : [42, 20, 24];
      let d = 1;
      for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, segDist(uu, vv, ...pts[i], ...pts[i + 1]));
      if (d < 0.028) c = [52, 211, 153];
      r += c[0]; g += c[1]; b += c[2];
    }
    const o = (y * size + x) * 4; const n = s * s;
    buf[o] = r / n; buf[o + 1] = g / n; buf[o + 2] = b / n; buf[o + 3] = 255;
  }
  return png(size, buf);
}
for (const [name, size, pad] of [['icon-192.png', 192, 0.04], ['icon-512.png', 512, 0.04], ['icon-512-maskable.png', 512, 0.14],
  ['apple-touch-icon-180.png', 180, 0.06], ['apple-touch-icon-167.png', 167, 0.06], ['apple-touch-icon-152.png', 152, 0.06]]) {
  writeFileSync(join(out, name), render(size, pad));
}
writeFileSync(join(out, '..', 'favicon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#0b0f14"/><polyline fill="none" stroke="#34d399" stroke-width="4" stroke-linejoin="round" points="${pts.map(([x, y]) => `${(x * 64).toFixed(1)},${(y * 64).toFixed(1)}`).join(' ')}"/></svg>`);
console.log('icons written to', out);
