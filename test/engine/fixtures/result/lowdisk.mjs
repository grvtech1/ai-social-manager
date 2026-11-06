// helper for result.test.mjs: runs render.mjs (same arguments) on a machine that reports 100 MB free on every drive. node lowdisk.mjs <render.mjs arguments>
import fs from 'node:fs';
const real = fs.statfsSync;
fs.statfsSync = (p, o) => ({ ...real(p, o), bavail: 100 * 1048576 / 4096, bsize: 4096 });
await import('../../../../src/reels/engine/render.mjs');
