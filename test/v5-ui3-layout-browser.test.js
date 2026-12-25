// UI3 steps 2 and 3: the one size system, in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs).
// Home, Videos, Post, Edit, Script, Make, Review, Results and Settings at 1280, 760 and 390 px: no sideways overflow, no clipped or overlapping
// control text, no text under 12 px, controls 40 px (44 px at 390), main buttons 48 px. Then the things only a browser shows: queued Make text
// cards readable from the real computed layers, "Paper drawing" on one line, the Script look cell and look menu, a Review step link of 44 px
// and a step bar that wraps cleanly near 760 px, and clicks on Edit words that wrap over three lines.
// The exceptions are named in EXCEPT below (see commit 30385c2f and test/v5-ui3-size.test.js); a failure prints the element, so a new
// exception is added there with its reason, never by loosening a check.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-ui3-layout-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves layout-<screen>-<width>.png. Expected time: about 70 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, startKit, click, sleep } from './v5-ui3-browser-kit.mjs';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { FILLED } from './editor-ai-pass-helpers.js';

const WIDTHS = [1280, 760, 390];
const TAKE_SECONDS = Math.ceil(FILLED.at(-1).end + 1);
const PLANNED = 'document.querySelectorAll(".ln").length > 1 && [...document.querySelectorAll(".ln [data-tag]")].every((b) => b.dataset.look || b.disabled) && !document.querySelector(".pick-note[role=status]")?.textContent.includes("Picking")';

/** A recording-first video whose take is transcribed (the Edit screen shows its words). Copied from test/v5-edit-browser.test.js. */
async function editVideo(db) {
  const file = path.join(paths.uploads, 'layout-take.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=180x320:r=15:d=${TAKE_SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=16000:d=${TAKE_SECONDS}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-c:a', 'aac', '-b:a', '32k', '-shortest', file]);
  const { contentId } = createRecording(db, settingsFor(db), { title: 'My recording', language: 'hinglish' });
  const meta = { takeLook: { seconds: TAKE_SECONDS }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: FILLED.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", newId('ast'), file, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  return contentId;
}

/**
 * Runs in the page. Looks at what is drawn in #view and #top and answers lists of problems (empty lists = fine).
 * EXCEPT = controls that are not boxes of their own: the words and marks inside the transcript (their hit area is drawn invisibly, step 3),
 * hidden-for-sight text, the segments of the Make timeline (an SVG), and anything inside a picture frame (labels, not controls).
 */
function audit(width) {
  const min = width <= 640 ? 44 : 40;
  const CONTROLS = 'button, .btn, a.back, a.st-link, summary, select, textarea, input[type=text], input[type=search], input[type=url]';
  const EXCEPT = ['.tx .w', '.tx .ts', '.tx .tag', '.sr', '.mk-seg'];
  const name = (e) => `${e.tagName.toLowerCase()}.${String(e.className?.baseVal ?? e.className).trim().replace(/\s+/g, '.')}:${(e.textContent ?? '').trim().slice(0, 24)}`;
  const shown = (e) => {
    if (e.closest('[hidden]') || !e.checkVisibility()) return false; // checkVisibility: a field inside a closed <details> still has a size
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  };
  const scrolls = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  const floats = (e) => { for (let p = e; p; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') return true; } return false; };
  const all = [...document.querySelectorAll('#view *, #top *')];
  const controls = all.filter((e) => e.matches(CONTROLS) && shown(e) && !EXCEPT.some((s) => e.matches(s)) && !e.closest('.fr, svg, .lmenu'));
  const out = { overflow: [], clipped: [], overlap: [], small: [], size: [], main: [] };
  if (document.documentElement.scrollWidth > width) out.overflow.push(`page ${document.documentElement.scrollWidth} > ${width}`);
  for (const e of all) {
    if (!shown(e) || e.closest('svg') || e.matches('.sr') || scrolls(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.right > width + 0.5 || r.left < -0.5) out.overflow.push(`${name(e)} ${Math.round(r.left)}..${Math.round(r.right)}`);
  }
  for (const e of controls) {
    const r = e.getBoundingClientRect();
    if (!e.matches('select, textarea, input') && (e.scrollWidth > e.clientWidth + 1 || (getComputedStyle(e).overflowY !== 'visible' && e.scrollHeight > e.clientHeight + 2))) out.clipped.push(name(e));
    if (r.height < min - 0.5) out.size.push(`${name(e)} ${Math.round(r.height)} < ${min}`);
    if (e.matches('.btn.k, .btn.y') && r.height < 47.5) out.main.push(`${name(e)} ${Math.round(r.height)} < 48`);
  }
  for (let i = 0; i < controls.length; i += 1) {
    for (let j = i + 1; j < controls.length; j += 1) {
      const [a, b] = [controls[i], controls[j]];
      if (a.contains(b) || b.contains(a) || floats(a) || floats(b)) continue;
      const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
      const area = Math.max(0, Math.min(p.right, q.right) - Math.max(p.left, q.left)) * Math.max(0, Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top));
      if (area > 4) out.overlap.push(`${name(a)} over ${name(b)} (${Math.round(area)} px2)`);
    }
  }
  for (const e of all) {
    if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const size = parseFloat(getComputedStyle(e).fontSize);
    if (size < 11.99) out.small.push(`${name(e)} ${size}px`);
  }
  return out;
}

const READY = {
  home: 'document.querySelector("#now-slot .lead") !== null',
  videos: 'document.querySelector(".videos-page") !== null',
  post: 'document.querySelector(".post-page .box") !== null',
  edit: 'document.querySelector(".tx .w") !== null',
  script: PLANNED,
  make: 'document.querySelector(".make-page .mk-cell") !== null',
  review: 'document.querySelector(".review-video") !== null',
  results: 'document.querySelector("#view h1, #view h2") !== null',
  settings: 'document.querySelector(".set-page") !== null',
};

const open = async (page, hash, width, ready) => {
  await page.size(width);
  await page.go(hash, `!document.getElementById("view").hasAttribute("aria-busy") && (${ready})`);
  await sleep(300);
};
const run = (page, width) => page.evalJs(`(${audit.toString()})(${width})`);

test('UI3 layout and size in a real browser', { skip, timeout: 300_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t, { prepare: async (db) => ({ editId: await editVideo(db) }) });
  const review = seed.review.camera.open;
  const SCREENS = [
    ['home', '#/home'], ['videos', '#/videos'], ['post', `#/post/${review}`], ['edit', `#/edit/${seed.editId}`], ['script', `#/script/${review}`],
    ['make', `#/make/${review}`], ['review', `#/review/${review}`], ['results', '#/results'], ['settings', '#/settings'],
  ];

  for (const [screen, hash] of SCREENS) {
    await t.test(`${screen}: no overflow, no clipped or overlapping control text, no text under 12 px, control and main button sizes`, async () => {
      for (const width of WIDTHS) {
        await open(page, hash, width, READY[screen]);
        await shot(`layout-${screen}-${width}`);
        const found = await run(page, width);
        assert.deepEqual(found, { overflow: [], clipped: [], overlap: [], small: [], size: [], main: [] }, `${screen} at ${width}px`);
      }
    });
  }

  await t.test('Make: a queued text card is readable (4.5:1 from the real layers) and "Paper drawing" stays on one line, at 132 px and on the phone', async () => {
    for (const width of WIDTHS) {
      await open(page, `#/make/${review}`, width, READY.make);
      const found = await page.evalJs(`((probeWidth) => {
        const card = (state) => '<span class="fr mk-fr k-' + state + '"><span class="mk-txt"><span>Words on a text card</span></span><span class="mk-num">9</span><span class="tag t-riso">Paper drawing</span></span>';
        const page = document.querySelector('.make-page');
        const list = document.querySelector('.mk-cell').parentElement;
        const cell = document.createElement('li');
        cell.className = 'mk-cell';
        cell.innerHTML = '<button type="button" class="mk-shot" data-probe="grid">' + card('queued') + '</button>';
        list.appendChild(cell);
        const probes = document.createElement('div');
        probes.dataset.probe = 'fixed';
        for (const state of ['queued', 'making', 'paused']) {
          const box = document.createElement('div');
          box.style.width = probeWidth + 'px';
          box.innerHTML = card(state);
          probes.appendChild(box);
        }
        page.appendChild(probes);
        const parse = (c) => { const m = String(c).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
        const mix = (x, y, k) => ({ r: x.r * k + y.r * (1 - k), g: x.g * k + y.g * (1 - k), b: x.b * k + y.b * (1 - k) });
        const grey = (c, f) => { const m = /grayscale\\(([\\d.]+)\\)/.exec(f); if (!m) return c; const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; return mix({ r: l, g: l, b: l }, c, Number(m[1])); };
        const lum = (c) => { const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
        // The words' colour and the card's colour, through every opacity and grayscale filter from the words up to the page.
        const ratio = (el) => {
          const chain = []; for (let e = el; e; e = e.parentElement) chain.push(e);
          const behind = chain.map((e, i) => { let b = { r: 255, g: 255, b: 255 }; for (let k = chain.length - 1; k > i; k -= 1) { const bg = parse(getComputedStyle(chain[k]).backgroundColor); if (bg && bg.a > 0) b = mix(bg, b, bg.a); } return b; });
          let text = parse(getComputedStyle(el).color);
          let card = null;
          chain.forEach((e, i) => {
            const cs = getComputedStyle(e);
            const bg = parse(cs.backgroundColor);
            if (!card && bg && bg.a > 0) card = mix(bg, behind[i], bg.a);
            text = grey(text, cs.filter);
            if (card) card = grey(card, cs.filter);
            const o = parseFloat(cs.opacity);
            text = mix(text, behind[i], o);
            if (card) card = mix(card, behind[i], o);
          });
          const [a, b] = [lum(text), lum(card)].sort((x, y) => y - x);
          return (a + 0.05) / (b + 0.05);
        };
        const bad = [];
        for (const e of document.querySelectorAll('.k-queued .mk-txt > span, .k-making .mk-txt > span, .k-paused .mk-txt > span')) {
          if (e.getBoundingClientRect().width > 0 && ratio(e) < 4.5) bad.push('card text ' + ratio(e).toFixed(2) + ':1 in ' + e.closest('.fr').className);
        }
        for (const tag of document.querySelectorAll('.make-page .mk-fr .tag.t-riso')) {
          const r = tag.getBoundingClientRect();
          const f = tag.closest('.fr').getBoundingClientRect();
          if (tag.getClientRects().length !== 1 || r.height > 2 * parseFloat(getComputedStyle(tag).lineHeight || 30) || tag.scrollWidth > tag.clientWidth + 1 || r.right > f.right + 0.5) bad.push('tag wraps or is cut at frame width ' + Math.round(f.width));
        }
        const widths = [...document.querySelectorAll('[data-probe] .fr')].map((f) => Math.round(f.getBoundingClientRect().width));
        cell.remove(); probes.remove();
        return { bad, widths };
      })(132)`);
      assert.deepEqual(found.bad, [], `Make at ${width}px (frames ${found.widths})`);
      assert.ok(found.widths.length >= 4, 'the probes were drawn');
    }
  });

  await t.test('Script: the look cell does not cover the sentence, and the look menu rows are about 40 px', async () => {
    for (const width of WIDTHS) {
      await open(page, `#/script/${review}`, width, READY.script);
      const covers = await page.evalJs(`[...document.querySelectorAll('.ln')].flatMap((l) => {
        const [say, look] = [l.querySelector('.say'), l.querySelector('.lk')];
        if (!say || !look) return [];
        const [a, b] = [say.getBoundingClientRect(), look.getBoundingClientRect()];
        const area = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        return area > 1 ? [l.dataset.line + ' ' + Math.round(area)] : [];
      })`);
      assert.deepEqual(covers, [], `the look cell covers a sentence at ${width}px`);
      const tag = '.ln .lk > .tag[data-tag]:not([disabled])';
      await click(page, tag);
      await page.wait('document.querySelector(".lmenu .lo") !== null');
      const rows = await page.evalJs('[...document.querySelectorAll(".lmenu .lo")].map((e) => Math.round(e.getBoundingClientRect().height))');
      assert.ok(rows.length >= 5, `${rows.length} look options`);
      await shot(`layout-script-menu-${width}`);
      const want = width <= 640 ? 44 : 40;
      for (const h of rows) assert.ok(h >= want && h <= want + 32, `a look option is ${h} px (about ${want}; ${rows})`);
      await page.key('Escape', 'Escape', 27);
    }
  });

  await t.test('Review: the step links are 44 px and the step bar wraps cleanly near 760 px', async () => {
    for (const width of [820, 780, 760, 740, 700, 390]) {
      await open(page, `#/review/${review}`, width, READY.review);
      const found = await page.evalJs(`(() => {
        const bar = document.querySelector('.rv-page .steps');
        const b = bar.getBoundingClientRect();
        const items = [...bar.querySelectorAll('li.st')].map((e) => e.getBoundingClientRect());
        const bad = [];
        const links = [...bar.querySelectorAll('.st-link')].map((e) => e.getBoundingClientRect());
        if (!links.length) bad.push('no step link');
        for (const r of links) if (r.height < 44 - 0.5 || r.width < 44 - 0.5) bad.push('step link ' + Math.round(r.width) + 'x' + Math.round(r.height));
        if (bar.scrollWidth > bar.clientWidth + 1) bad.push('the bar scrolls sideways');
        items.forEach((r, i) => {
          if (r.left < b.left - 0.5 || r.right > b.right + 0.5) bad.push('step ' + (i + 1) + ' leaves the bar');
          items.slice(i + 1).forEach((o, k) => { const area = Math.max(0, Math.min(r.right, o.right) - Math.max(r.left, o.left)) * Math.max(0, Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top)); if (area > 1) bad.push('steps ' + (i + 1) + ' and ' + (i + k + 2) + ' overlap'); });
        });
        const rows = new Set(items.map((r) => Math.round(r.top / 4))).size;
        return { bad, rows };
      })()`);
      assert.deepEqual(found.bad, [], `step bar at ${width}px`);
      if (width === 760) await shot('layout-review-steps-760');
    }
  });

  await t.test('Edit: on a sentence that wraps over three lines, a word just below the time and just above a look mark is still the word that is hit', async () => {
    await open(page, `#/edit/${seed.editId}`, 320, READY.edit); // the narrowest phone: the sentences of this take need three lines only here
    const wrapped = await page.evalJs(`(() => {
      const lines = [...document.querySelectorAll('.tx .ln:not(.retake):not(.dropped)')].map((l) => {
        const words = [...l.querySelectorAll('button.w')].filter((w) => w.getClientRects().length);
        return { l, words, rows: new Set(words.map((w) => Math.round(w.getBoundingClientRect().top / 4))).size };
      }).sort((a, b) => b.rows - a.rows);
      return lines.length ? lines[0].rows : 0;
    })()`);
    assert.ok(wrapped >= 3, `a sentence wraps over 3 lines at 320 px (the widest wraps over ${wrapped})`);
    assert.equal(await page.evalJs('document.documentElement.scrollWidth'), 320, 'the page is no wider than the phone, with the film strip made too');
    const stolen = await page.evalJs(`(() => {
      const bad = [];
      for (const w of document.querySelectorAll('.tx button.w')) {
        w.scrollIntoView({ block: 'center', behavior: 'instant' }); // elementFromPoint sees only what is in the window
        const r = w.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        for (const fy of [0.2, 0.8]) {
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * fy);
          if (!hit || hit.closest('button.w') !== w) bad.push(w.dataset.w + ' at ' + fy + ' hit ' + (hit ? hit.tagName + '.' + hit.className : 'nothing'));
        }
      }
      return bad.slice(0, 10);
    })()`);
    assert.deepEqual(stolen, [], 'a time or look mark takes the click meant for a word');
    // A real click on the word that sits just under a time mark: it is cut, so the word was hit.
    const target = await page.evalJs(`(() => {
      const marks = [...document.querySelectorAll('.tx .ts, .tx .tag')].filter((m) => m.getClientRects().length).map((m) => m.getBoundingClientRect());
      for (const w of document.querySelectorAll('.tx button.w:not(.cut)')) {
        const r = w.getBoundingClientRect();
        if (marks.some((m) => r.top >= m.bottom - 1 && r.top - m.bottom < 14 && r.left < m.right && r.right > m.left)) { w.dataset.probe = '1'; return Number(w.dataset.w); }
      }
      return null;
    })()`);
    if (target !== null) {
      await click(page, '.tx button.w[data-probe="1"]');
      await page.wait(`document.querySelector('[data-w="${target}"]')?.classList.contains('cut')`);
      await shot('layout-edit-click-320');
    }
  });

  await t.test('the screens are clean: no script error, no CSP violation, no style attribute', async () => {
    await open(page, '#/home', 1280, READY.home);
    await page.guards(1280);
  });
});
