// Real page stills for a motion band (11 Oct, his note on video 3 v2: "the B-roll is not engaging, can it
// move?"). Each page is opened in a clean desktop browser (no logins), pinned bars hidden, and one
// still is taken at 2x. The exact screen boxes of the phrases he talks about are saved with it, so
// the band's camera moves and highlighter sweeps land on the real words.
//   node scripts/creator/motion-band/capture.cjs <pages.json> <out dir>
// pages.json: [{ id, url, width?, height?, top?, phrases: [text, ...], inputs?: [css selector, ...] }]
//   top: a text on the page; the still starts 24 CSS px above it (default: the page top)
//   height: CSS px kept below that point (default 1400)
// Output: <id>.png and pages.json: { id: { url, png, w, h, scale, phrases: { text: [[x, y, w, h], ...] },
//   inputs: { selector: [x, y, w, h] } } } in CSS px of the still (one box per line of the phrase).
// A phrase must sit in one text node (a link inside the sentence splits it: give the part up to it).
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/Gaurav/Documents/Deops mentor/bf 2 kaam/playwright/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');

const [pagesFile, outDir] = process.argv.slice(2);
if (!pagesFile || !outDir) {
  console.error('Usage: node scripts/creator/motion-band/capture.cjs <pages.json> <out dir>');
  process.exit(2);
}
const PAGES = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
const SCALE = 2;

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ chromiumSandbox: true });   // third-party pages: keep Chromium's sandbox on
  const result = {};
  try {
    for (const p of PAGES) {
      const width = p.width || 900;
      const ctx = await browser.newContext({ viewport: { width, height: 1000 }, deviceScaleFactor: SCALE, locale: 'en-IN' });
      const page = await ctx.newPage();
      await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForTimeout(4000);
      for (const label of [/^Reject non-essential$/i, /^Reject all$/i, /^Don.t Accept$/i]) {
        const b = page.getByRole('button', { name: label }).first();
        if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
      }
      // Bars that stay pinned over the page (sticky headers, notices) would sit on every still.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('body *')) {
          const s = getComputedStyle(el);
          if ((s.position === 'fixed' || s.position === 'sticky') && el.getBoundingClientRect().height < 200) el.style.visibility = 'hidden';
        }
        for (const sel of ['#siteNotice', '.mw-dismissable-notice', '#centralNotice', '.cdx-message']) document.querySelectorAll(sel).forEach((e) => e.remove());
      });
      // Only the kept part is rendered: a full-page still of a long article at 2x timed out (11 Oct).
      const h = p.height || 1400;
      await page.setViewportSize({ width, height: h });
      await page.waitForTimeout(500);
      const info = await page.evaluate(({ phrases, inputs, top }) => {
        const boxesOf = (text) => {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const i = n.textContent.indexOf(text);
            if (i < 0 || !n.parentElement || !n.parentElement.offsetParent) continue;
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + text.length);
            return [...r.getClientRects()].filter((b) => b.width > 1).map((b) => [b.x + scrollX, b.y + scrollY, b.width, b.height]);
          }
          return null;
        };
        let y0 = 0;
        if (top) {
          const b = boxesOf(top);
          if (b) y0 = Math.max(0, b[0][1] - 24);
        }
        const out = { y0, phrases: {}, inputs: {} };
        for (const t of phrases) out.phrases[t] = boxesOf(t);
        for (const sel of inputs) {
          const el = document.querySelector(sel);
          if (el) {
            const b = el.getBoundingClientRect();
            out.inputs[sel] = [b.x + scrollX, b.y + scrollY, b.width, b.height];
          }
        }
        return out;
      }, { phrases: p.phrases || [], inputs: p.inputs || [], top: p.top || null });
      // Scroll the kept part into view; near the page end the browser may stop short, so read back
      // where it really is.
      info.y0 = await page.evaluate((y) => { window.scrollTo(0, y); return window.scrollY; }, info.y0);
      await page.waitForTimeout(600);
      const png = path.join(outDir, `${p.id}.png`);
      await page.screenshot({ path: png, timeout: 120_000 });
      const shift = (b) => b && b.map(([x, y, w, hh]) => [Math.round(x), Math.round(y - info.y0), Math.round(w), Math.round(hh)]);
      const missing = Object.entries(info.phrases).filter(([, b]) => !b).map(([t]) => t);
      result[p.id] = {
        url: p.url, png: path.basename(png), w: width, h, scale: SCALE,
        phrases: Object.fromEntries(Object.entries(info.phrases).map(([t, b]) => [t, shift(b)])),
        inputs: Object.fromEntries(Object.entries(info.inputs).map(([s, b]) => [s, shift([b])[0]])),
      };
      console.log(`${p.id}: ${png}${missing.length ? `; NOT FOUND: ${missing.join(' | ')}` : ''}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(outDir, 'pages.json'), `${JSON.stringify(result, null, 1)}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
