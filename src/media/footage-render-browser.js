// The browser and server of one effects render job: the app's own launcher, every connection but the job's server dead
// (the reels engine's network block), the drawing page, and the choice between the graphics chip and the processor.
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser } from './cdp.js';
import { startPartServer } from './footage-render-server.js';
import { NETWORK_BLOCK_FLAGS, proxyBypassFlag } from '../reels/engine/lib/browserflags.mjs';

export const BROWSER_GONE = ['cdp_closed', 'cdp_timeout', 'cdp_error', 'browser_failed'];
const CALL_MS = 90_000; // one frame without a graphics chip is a few seconds
// A picture nothing moves: what the chip gives back for it says whether it may be trusted with the video.
const UNTOUCHED = { id: 'identity', frames: 1, moments: 1, inputs: { a: {} }, scene: { v: 1, camera: [], room: 1.3, fringe: 0, shutter: 0.5, grain: 0, seed: 0 } };
const CHIP = process.platform === 'win32' ? ['--use-gl=angle', '--use-angle=d3d11'] : [];
const SOFTWARE = ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'];
// The app's launcher has its own --disable-features, which a second one would replace.
const LOCKED = ['--force-color-profile=srgb', '--ignore-gpu-blocklist', ...NETWORK_BLOCK_FLAGS.filter((f) => !f.startsWith('--disable-features'))];

/** A browser on the drawing page. */
async function openPage({ launch, server, size, flags }) {
  const browser = await launch({ ...size, extraArgs: [...flags, ...LOCKED, proxyBypassFlag(server.port)] });
  try {
    const { targetId } = await browser.cdp.send('Target.createTarget', { url: server.url });
    const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    browser.cdp.timeoutMs = CALL_MS;
    const js = async (expression) => {
      const r = await browser.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    for (let tries = 0; (await js('document.title')) !== 'ready'; tries += 1) {
      if (tries > 200) throw new Error('The effects page did not start.');
      await sleep(50);
    }
    return { browser, js };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

/** The page on the graphics chip when an untouched picture comes back exact from it, else drawn by the processor. */
async function choosePage({ forceSoftware, ...open }) {
  for (const forced of forceSoftware ? [true] : [false, true]) {
    const page = await openPage({ ...open, flags: forced ? SOFTWARE : CHIP });
    try {
      const info = await page.js(`host.start(${JSON.stringify(open.size)})`);
      const off = await page.js(`host.identity(${JSON.stringify(UNTOUCHED)})`);
      const software = forced || info.software;
      if (off <= (software ? 1 : 0)) return { ...page, software };
      await page.browser.close();
    } catch (error) {
      await page.browser.close();
      if (forced || BROWSER_GONE.includes(error.code)) throw error;
    }
  }
  const reason = 'This computer changes the colours of the picture while it draws, so the effect is not drawn.';
  throw Object.assign(new Error(reason), { reason });
}

/**
 * -> { size, page: { browser, js, software }, job, close() }. `job` is set by the part being drawn: what the server asks
 * it for ({ input(key, n), output(k, body), expected() }).
 */
export async function openDrawing({ size, forceSoftware, launch = launchBrowser }) {
  const bench = { size, job: null };
  const server = await startPartServer({
    size: size.width * size.height * 4,
    input: (key, n) => bench.job?.input(key, n) ?? null,
    output: (k, body) => bench.job?.output(k, body),
    expected: () => bench.job?.expected(),
  });
  try {
    bench.page = await choosePage({ launch, server, size, forceSoftware });
  } catch (error) {
    await server.close();
    throw error;
  }
  bench.close = async () => { await bench.page.browser.close(); await server.close(); };
  return bench;
}
