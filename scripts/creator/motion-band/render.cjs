// Renders a motion band (stage.html + one timeline script per video) frame by frame: every frame is
// drawn for its exact time, captured at 2x (2160x942) and piped to ffmpeg, so motion is smooth and
// lands on the spoken words. The sounds the scene asks for are written next to the video
// (<out>.sfx.json, on the timeline's clock) for the mixer. Fonts are the app's own (assets/fonts).
//   node scripts/creator/motion-band/render.cjs <timeline.js> <stills dir with pages.json> <out.mp4> [--fps 30] [--range 6.5:12]
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/Gaurav/Documents/Deops mentor/bf 2 kaam/playwright/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');

const args = process.argv.slice(2);
const flag = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : dflt; };
const fps = Number(flag('--fps', '30'));
const range = flag('--range', null);
const at = flag('--at', null);  // "8.9,12.3": PNG stills at these times instead of a video (for checking)
const [timeline, stillsDir, out] = args;
if (!timeline || !stillsDir || !out) {
  console.error('Usage: node scripts/creator/motion-band/render.cjs <timeline.js> <stills dir> <out.mp4> [--fps 30] [--range a:b]');
  process.exit(2);
}
const FONTS = path.resolve(__dirname, '../../../assets/fonts');
const fontCss = [['400', 'Inter_400Regular'], ['600', 'Inter_600SemiBold'], ['700', 'Inter_700Bold'], ['800', 'Inter_800ExtraBold']]
  .map(([w, f]) => `@font-face{font-family:Inter;font-weight:${w};src:url('${pathToFileURL(path.join(FONTS, `${f}.ttf`)).href}')}`).join('\n');

async function main() {
  const pages = JSON.parse(fs.readFileSync(path.join(stillsDir, 'pages.json'), 'utf8'));
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1080, height: 471 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { console.error(`page error: ${e.message}`); process.exitCode = 1; });
    await page.goto(pathToFileURL(path.join(__dirname, 'stage.html')).href);
    await page.addStyleTag({ content: fontCss });
    await page.evaluate(async () => {
      await Promise.all(['400', '600', '700', '800'].map((w) => document.fonts.load(`${w} 20px Inter`)));
      await document.fonts.ready;
    });
    await page.evaluate(([p, a]) => { window.PAGES = p; window.ASSETS = a; }, [pages, pathToFileURL(path.resolve(stillsDir)).href]);
    await page.addScriptTag({ path: path.resolve(timeline) });
    await page.evaluate(async () => { await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); });
    const cfg = await page.evaluate(() => window.MB_CONFIG);
    if (!cfg) throw new Error('the timeline must set window.MB_CONFIG = { start, end }');
    if (at) {
      for (const t of at.split(',').map(Number)) {
        await page.evaluate((tt) => window.renderAt(tt), t);
        const png = path.resolve(out).replace(/\.mp4$/i, `_${t.toFixed(2)}.png`);
        await page.screenshot({ path: png });
        console.log(`still ${png}`);
      }
      return;
    }
    const [a, b] = range ? range.split(':').map(Number) : [cfg.start, cfg.end];
    const n = Math.round((b - a) * fps);
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
      '-vf', 'scale=out_color_matrix=bt601:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '15',
      '-color_range', 'tv', '-colorspace', 'smpte170m', '-color_primaries', 'bt470bg', '-color_trc', 'smpte170m', path.resolve(out)],
    { stdio: ['pipe', 'inherit', 'inherit'] });
    const t0 = Date.now();
    for (let i = 0; i < n; i += 1) {
      await page.evaluate((t) => window.renderAt(t), a + i / fps);
      const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(buf)) await once(ff.stdin, 'drain');
      if (i % 300 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }
    ff.stdin.end();
    const [code] = await once(ff, 'close');
    if (code) throw new Error(`ffmpeg exited ${code}`);
    const sounds = await page.evaluate(() => window.MB_SOUNDS);
    fs.writeFileSync(path.resolve(out).replace(/\.mp4$/i, '.sfx.json'), `${JSON.stringify({ start: a, end: b, sounds }, null, 1)}\n`);
    console.log(`wrote ${out}: ${n} frames, ${sounds.length} sounds, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
