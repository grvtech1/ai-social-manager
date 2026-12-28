// What the browser tests of the first edit share: made-up takes as real files, the stand-in server at the browser's network layer, presses and
// pictures. Used by v5-edit-first-browser.test.js and v5-edit-short-browser.test.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { sleep } from './v5-ui3-browser-kit.mjs';
import { ID, server as standIn } from './v5-edit-route-kit.js';
import { TAKES, editorTakes, firstPackage, secondsOf, takesAnswer } from './v5-edit-first-fixture.js';

const COLOUR = ['0x8a5a44', '0x4f6b4a', '0x44546b'];
const at = (name) => path.join(paths.data, 'uploads', name);
export async function media(takes = TAKES) {
  fs.mkdirSync(at(''), { recursive: true });
  for (const [k, take] of takes.entries()) {
    const d = secondsOf(take);
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${COLOUR[k]}:s=270x480:r=30:d=${d}`, '-f', 'lavfi', '-i', `sine=frequency=${220 + 110 * k}:sample_rate=48000:d=${d}`,
      '-vf', `drawbox=x='mod(t*90,230)':y=${90 + 120 * k}:w=40:h=40:color=white:t=fill`, '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', '-g', '15', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-b:a', '64k', '-t', String(d), '-video_track_timescale', '30000', '-threads', '2', at(`${take.id}.mp4`)]);
    await ffmpeg(['-y', '-v', 'error', '-ss', '1', '-i', at(`${take.id}.mp4`), '-frames:v', '1', at(`${take.id}.jpg`)]);
  }
  fs.writeFileSync(at('list.txt'), takes.map((t) => `file '${t.id}.mp4'`).join('\n'));
  await ffmpeg(['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', at('list.txt'), '-c', 'copy', '-movflags', '+faststart', at('roll_e2e.mp4')]);
}

export async function standingIn(page, over = {}, takes = TAKES) {
  const app = standIn({ editorTakes: editorTakes(takes), ...(over.pkg ? {} : { pkg: firstPackage() }), ...over, reads: {
    [`/api/content/${ID}/takes`]: () => takesAnswer(takes),
    ...Object.fromEntries(takes.map((t, k) => [`/api/assets/${t.id}/waveform`, () => ({ peaks: Array.from({ length: 120 }, (_, n) => 0.2 + 0.6 * Math.abs(Math.sin(n / (3 + k)))) })])),
    [`/api/content/${ID}/editor/effects/suggest`]: () => ({ popups: [], dismissed: [] }),
    ...over.reads,
  } });
  const fulfil = (requestId, status, type, body) => page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }], body: body.toString('base64') })
    .catch((e) => { if (!/Invalid InterceptionId/.test(e.message)) throw e; }); // the page moved on before its answer: nobody waits for it
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url);
    const frame = /^\/api\/takes\/(\w+)\/frame$/.exec(url.pathname);
    if (frame) return fulfil(requestId, 200, 'image/jpeg', fs.readFileSync(at(`${frame[1]}.jpg`)));
    const res = await app.fetch(url.pathname + url.search, { method: request.method, body: request.postData });
    return fulfil(requestId, res.status, 'application/json', Buffer.from(JSON.stringify(await res.json())));
  });
  await page.send('Fetch.enable', { patterns: [`*/api/content/${ID}`, `*/api/content/${ID}/*`, '*/api/takes/*', '*/api/jobs/j1', '*/api/assets/*/waveform'].map((urlPattern) => ({ urlPattern })) });
  return app;
}
export async function click(page, sel) {
  const p = await page.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); if (r.bottom > innerHeight - 10 || r.top < 0 || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  assert.ok(p, `no ${sel}`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
  await sleep(350);
}
const KEYS = { k: ['KeyK', 75], Escape: ['Escape', 27], Enter: ['Enter', 13], Tab: ['Tab', 9] };
export async function key(page, name) {
  const [code, windowsVirtualKeyCode] = KEYS[name];
  const text = name === 'Enter' ? { text: '\r' } : name === 'k' ? { text: 'k' } : {};
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode, ...text });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode });
  await sleep(150);
}
export async function shot(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await sleep(350); // after a jump the page is painted in parts
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
}
export const slip = (page) => page.evalJs('document.querySelector("#e-first").textContent.replace(/\\s+/g, " ").trim()');
export const until = async (page, js, what, ms = 40_000) => { for (let n = 0; n < ms / 100; n += 1) { if (await page.evalJs(`Boolean(${js})`)) return; await sleep(100); } assert.fail(`${what}: ${await slip(page)}`); };
export const slipSays = (page, text, ms) => until(page, `document.querySelector("#e-first").textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(text)})`, text, ms);
export const kept = (app) => app.truth().takePlan.lines.filter((l) => l.status === 'kept').length;
export const READY = 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelector("#e-first .fe-slip")';
export const top = (page) => page.evalJs('window.scrollTo(0, 0)');
export const sideways = (page) => page.evalJs('document.documentElement.scrollWidth - document.documentElement.clientWidth');
