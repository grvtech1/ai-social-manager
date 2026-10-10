// Real screens of web pages for the clip half of a video: each page in a clean phone browser (no
// logins), optional cookies declined, everything pinned over the page hidden (sticky header, ads),
// the exact words he says highlighted like a marker, scrolled on cue and captured frame by frame
// at 25 fps in the exact shape of the card a split point shows a recording in (850×371, made at
// 1700×742), so the app shows it whole (no auto-zoom cutting words off). Every frame is the real page.
//   node scripts/creator/page-bands.cjs <clips.json> <out dir> [clip id ...]
// clips.json: [{ id, url, seconds, width?, keys: [{ at, anchor, offset }], marks: [{ text, from, to, toSentenceEnd? } | { text, spans }] }]
//   from/to: the marker sweeps over the words from `from` to `to` and then stays.
//   spans: [[on, off], ...]: the marker sweeps in (0.4 s) at each `on` and is gone at `off`, so a row of a
//   table can light up only while he talks about it, and again later. One mark per text: a second
//   mark with the same text would land inside the first.
//   tag: only text inside this element type counts ("TD": the table cell, when the same words
//   also appear in a paragraph above it).
//   at: seconds; the page scrolls (eased) so the anchor sits `offset` CSS px below the top of the 157 px
//   band. An anchor is 'top', a text on the page, or 'mark:N' (the Nth highlight). A highlight's text
//   must sit in one text node (a link inside the sentence splits it: highlight up to the link).
// Playwright comes from PLAYWRIGHT_MODULE (default: the copy in the creator's playwright project).
// Some sites (OpenAI) block automated browsers after a few loads: never work around it; use a
// reputable report of the same fact that the video also cites. Example: twin/examples/ai-agents-page-bands.json.
const { chromium, devices } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/Gaurav/Documents/Deops mentor/bf 2 kaam/playwright/node_modules/playwright');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const FPS = 25;
const [clipsFile, outDir] = process.argv.slice(2);
if (!clipsFile || !outDir) {
  console.error('Usage: node scripts/creator/page-bands.cjs <clips.json> <out dir> [clip id ...]');
  process.exit(2);
}
const CLIPS = JSON.parse(fs.readFileSync(clipsFile, 'utf8'));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

// width: the phone's CSS width (default 360). A wider phone (e.g. 440) shows a little more of the
// page at a slightly smaller text size, in the same 1700×742 frame: for a table whose header and
// rows would not fit together. Only the screen size changes, never the page's content.
async function openPage(browser, url, width = 360) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width, height: Math.round((width * 742) / 1700) }, deviceScaleFactor: 1700 / width, locale: 'en-IN' });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(5000);
    const broken = await page.evaluate(() => /couldn.t load/i.test(document.body.innerText.slice(0, 300)));
    if (!broken) return { ctx, page };
    await ctx.close();
  }
  throw new Error(`${url} did not load`);
}

async function prepare(page) {
  // Decline everything optional, as a careful viewer would.
  for (const label of [/^Reject non-essential$/i, /^Don.t Accept$/i, /^Reject all$/i]) {
    const b = page.getByRole('button', { name: label }).first();
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
  }
  // Some sites reload after the cookie choice; wait until the page has settled again.
  await page.waitForTimeout(1500);
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(2500);
  // Load lazy content top to bottom, then come back.
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < h; y += 600) {
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await page.waitForTimeout(60);
  }
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    const s = document.createElement('style');
    s.textContent = 'mark.hl{color:inherit;background-image:linear-gradient(#ffe45c,#ffe45c);background-repeat:no-repeat;background-color:transparent;background-size:0% 100%;padding:0 1px;border-radius:2px}';
    document.head.appendChild(s);
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(1500);
}

async function anchorY(page, anchor, offset = 0) {
  if (anchor === 'top') return 0;
  const y = await page.evaluate((a) => {
    if (a.startsWith('mark:')) {
      const m = document.querySelectorAll('mark.hl')[Number(a.slice(5))];
      return m ? m.getBoundingClientRect().top + window.scrollY : null;
    }
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode;
      if (n.textContent.includes(a) && n.parentElement.offsetParent !== null) return n.parentElement.getBoundingClientRect().top + window.scrollY;
    }
    return null;
  }, anchor);
  if (y === null) throw new Error(`anchor not found: ${anchor}`);
  return Math.max(0, Math.round(y - offset));
}

// toSentenceEnd: highlight from the text to the end of its sentence (the page may use special
// hyphens or spaces inside the sentence that a typed copy would not match).
async function addMark(page, text, toSentenceEnd = false, index = 0, tag = null) {
  const ok = await page.evaluate(([t, toEnd, idx, tg]) => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode;
      const i = n.textContent.indexOf(t);
      if (i >= 0 && n.parentElement.offsetParent !== null && (!tg || n.parentElement.tagName === tg)) {
        const dot = n.textContent.indexOf('.', i + t.length);
        const end = toEnd && dot > 0 ? dot + 1 : i + t.length;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, end);
        const m = document.createElement('mark');
        m.className = 'hl';
        m.dataset.i = String(idx);  // progress is matched by this, not by page order
        r.surroundContents(m);
        return true;
      }
    }
    return false;
  }, [text, toSentenceEnd, index, tag]);
  if (!ok) throw new Error(`text to highlight not found: ${text}`);
}

async function capture(browser, clip) {
  const dir = path.join(outDir, 'frames', clip.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const { ctx, page } = await openPage(browser, clip.url, clip.width ?? 360);
  await prepare(page);
  for (const [i, m] of clip.marks.entries()) await addMark(page, m.text, m.toSentenceEnd, i, m.tag ?? null);
  const keys = [];
  for (const k of clip.keys) keys.push({ at: k.at, y: await anchorY(page, k.anchor, k.offset) });
  const total = Math.round(clip.seconds * FPS);
  for (let f = 0; f < total; f += 1) {
    const t = f / FPS;
    let y = keys[0].y;
    for (let i = 1; i < keys.length; i += 1) {
      if (t >= keys[i].at) y = keys[i].y;
      else if (t > keys[i - 1].at) {
        y = keys[i - 1].y + (keys[i].y - keys[i - 1].y) * ease((t - keys[i - 1].at) / (keys[i].at - keys[i - 1].at));
        break;
      } else break;
    }
    const progress = clip.marks.map((m) => {
      if (m.spans) {
        const sp = m.spans.find(([on, off]) => t >= on && t < off);
        return sp ? Math.min(1, (t - sp[0]) / 0.4) : 0;
      }
      return Math.min(1, Math.max(0, (t - m.from) / (m.to - m.from)));
    });
    await page.evaluate(([yy, ps]) => {
      window.scrollTo(0, yy);
      // Anything pinned over the page is hidden: ads at the bottom (they rotate every few seconds)
      // and the site's sticky header, which would cover a third of this short band. The article
      // itself is untouched; the card names the source under it.
      for (const el of document.querySelectorAll('body *')) {
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' || cs.position === 'sticky') el.style.visibility = 'hidden';
      }
      document.querySelectorAll('mark.hl').forEach((m) => { m.style.backgroundSize = `${((ps[Number(m.dataset.i)] ?? 0) * 100).toFixed(1)}% 100%`; });
    }, [Math.round(y), progress]);
    if (f === 0) {
      // The site turns its header sticky only after a scroll: let it settle, then hide it again,
      // so the first frame matches the rest (no header flash on the cut).
      await page.waitForTimeout(700);
      await page.evaluate(() => document.querySelectorAll('body *').forEach((el) => { const p = getComputedStyle(el).position; if (p === 'fixed' || p === 'sticky') el.style.visibility = 'hidden'; }));
    }
    await page.screenshot({ path: path.join(dir, `f${String(f).padStart(4, '0')}.png`) });
  }
  await ctx.close();
  const out = path.join(outDir, `${clip.id}.mp4`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(dir, 'f%04d.png'), '-vf', 'scale=1700:742:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-movflags', '+faststart', out]);
  console.log('made', clip.id, `${clip.seconds}s`);
}

(async () => {
  const only = process.argv.slice(4);
  const browser = await chromium.launch({ headless: true });
  for (const clip of CLIPS.filter((c) => !only.length || only.includes(c.id))) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await capture(browser, clip);
        break;
      } catch (e) {
        console.log(attempt < 3 ? 'retrying' : 'FAILED', clip.id, e.message.slice(0, 160));
      }
    }
  }
  await browser.close();
})();
