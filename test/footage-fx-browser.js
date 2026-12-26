// The runtime in the app's own private browser, on the software path, so that every machine draws the same. The page is
// served with the Edit page's kind of policy: scripts from the app only, no style attributes, no eval.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../src/footage-fx');
const SOFTWARE = ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--force-color-profile=srgb', '--ignore-gpu-blocklist',
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'];
export const noBrowser = locateBrowser() ? false : 'No browser on this computer (Microsoft Edge or Google Chrome): the drawing is not tested';

// Made-up pictures, drawn in the page: no file, no person. `chart` has thin lines, blocks and ramps; `side` marks which
// shot a pixel came from (red ramp = old shot, blue ramp = new shot, never any green).
const HELPERS = `
window.picture = (width, height, at) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([...at(x / width, y / height, x, y), 255], (y * width + x) * 4);
  return { data, width, height };
};
window.chart = (width, height) => window.picture(width, height, (u, v, x, y) => {
  if (v < 0.25) return [(x >> 1) & 1 ? 235 : 20, (x >> 1) & 1 ? 235 : 20, (x >> 1) & 1 ? 235 : 20];
  if (v < 0.5) return [Math.round(u * 255), Math.round(v * 255), 96];
  if (v < 0.75) return ((x >> 4) + (y >> 4)) & 1 ? [200, 170, 60] : [40, 70, 110];
  return Math.hypot(u - 0.5, (v - 0.87) * 1.78) < 0.2 ? [240, 240, 240] : [120, 40, 40];
});
window.shot = (width, height, which) => window.picture(width, height, (u) => (which === 'old'
  ? [60 + Math.round(u * 180), 0, 0] : [0, 0, 60 + Math.round(u * 180)]));
window.compositor = async (part, width, height, page, font, wall) => {
  const { createCompositor } = await import('/fx/runtime/index.js');
  const rt = createCompositor(document.createElement('canvas'), { width, height });
  await rt.load(part, { page, wall, font: font && Uint8Array.from(atob(font), (c) => c.charCodeAt(0)) });
  return rt;
};
// a printed page without a font (the same everywhere): each word box is a row of dark letters on cream
window.printed = (page, words) => window.picture(page.width, page.height, (u, v, x, y) => {
  const inWord = words.some((w) => x >= w.x && x < w.x + w.w && y >= w.y + 8 && y < w.y + w.h - 7 && (x - w.x) % 20 < 12);
  return inWord ? [24, 22, 20] : [250, 247, 240];
});
window.base64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
window.toPng = async (bytes, width, height) => {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(bytes), width, height), 0, 0);
  return window.base64(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()));
};
window.fromPng = async (text) => {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
  context.drawImage(bitmap, 0, 0);
  return window.base64(new Uint8Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data));
};
window.ready = true;
`;

export async function openPage(t, { flags = SOFTWARE } = {}) {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'");
    const file = req.url.startsWith('/fx/') ? path.join(ROOT, path.normalize(req.url.slice(4))) : null;
    if (file?.startsWith(ROOT + path.sep) && file.endsWith('.js') && fs.existsSync(file)) {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(fs.readFileSync(file));
    } else if (req.url === '/helpers.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(HELPERS);
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><meta charset="utf-8"><title>fx</title><script type="module" src="/helpers.js"></script>');
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const browser = await launchBrowser({ width: 600, height: 600, extraArgs: flags });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const { targetId } = await browser.cdp.send('Target.createTarget', { url: `http://127.0.0.1:${server.address().port}/` });
  const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async (expression) => {
    const r = await browser.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 200 && !(await evaluate('window.ready === true')); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  /** Runs `body` (a function of one argument) in the page. */
  return (body, arg) => evaluate(`(${body})(${JSON.stringify(arg ?? null)})`);
}

/** Largest and mean difference of two RGBA buffers, colour channels only. */
export function difference(a, b) {
  let most = 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (i % 4 === 3) continue;
    const d = Math.abs(a[i] - b[i]);
    if (d > most) most = d;
    sum += d;
  }
  return { most, mean: sum / ((a.length / 4) * 3) };
}
