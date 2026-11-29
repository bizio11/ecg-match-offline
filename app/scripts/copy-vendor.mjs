// Copies runtime vendor files into public/ so they are served locally and precached
// by the service worker (no CDN at runtime).
import { copyFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const dest = join(root, 'public', 'vendor');
mkdirSync(dest, { recursive: true });
const src = require.resolve('@techstark/opencv-js/dist/opencv.js');
const target = join(dest, 'opencv.js');
if (!existsSync(target) || statSync(target).size !== statSync(src).size) copyFileSync(src, target);
console.log('vendor: opencv.js ->', target, (statSync(target).size / 1e6).toFixed(1), 'MB');
