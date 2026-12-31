// "Try another opening" (?ui=3) in a real browser with real sound and picture, on the made-up recording of v5-edit-openings-fixture.js: what is in sight, what he
// hears and reads while an opening plays, his video afterwards, his own sentence, the keyboard, and a phone. The asks about this video are answered at the browser's
// network layer by the route kit's stand-in server, which gives a plan only when it is asked for, as the app does.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-openings-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { focused, skip, sleep, startKit } from './v5-ui3-browser-kit.mjs';
import { ID } from './v5-edit-route-kit.js';
import { click, key, media, shot, sideways, standingIn, top } from './v5-edit-first-browser-kit.js';
import { MOVED, SENTENCES, TAKE, WORDS, answerFor, asServed, planOf, raw, recording, useOpening } from './v5-edit-openings-fixture.js';
import { OPENINGS_AT, valid } from './v5-edit-openings-page.js';
import { OPENINGS as O } from '../public/v5/strings/en.openings.js';

const READY = 'document.querySelector("#e-video")?.readyState >= 1 && document.querySelector("#e-op-open")';
const SLIP = '#e-opening';
const on = (name) => `${SLIP} [data-opening="${name}"]`;

test('other openings in Edit: in sight, heard, used, undone; his own sentence; keyboard; phone', { skip: skip || (!locateFfmpeg() && 'no ffmpeg'), timeout: 300_000 }, async (t) => {
  const { page } = await startKit(t); // the seed wants an empty data folder: the file comes after
  const take = { id: TAKE, words: WORDS };
  await media([take]);
  const pkg = valid(recording());
  const { takes, ...rest } = raw(pkg).takes;
  let wait = 0; // ms the server needs for a plan
  const app = await standingIn(page, {
    pkg, plan: (state) => ({ rev: state.rev, ...planOf(state.pkg) }), commands: { 'opening.use': useOpening },
    answers: { [OPENINGS_AT]: async (state, query) => {
      const wanted = query.get('plan');
      if (wanted) await sleep(wait);
      return asServed(answerFor(state.pkg, state.rev, { line: query.get('line'), greeting: true }), wanted, query.get('skip'));
    } },
    reads: { [`/api/content/${ID}/takes`]: () => ({ ...rest, takes: takes.map((x) => ({ ...x, url: `/files/uploads/${TAKE}.mp4`, proxyUrl: `/files/uploads/${TAKE}.mp4` })) }) },
  }, [take]);
  const { evalJs } = page;
  const window_ = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const text = (sel) => evalJs(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  const until = async (js, what, ms = 15_000) => { for (let n = 0; n < ms / 50; n += 1) { if (await evalJs(`Boolean(${js})`)) return; await sleep(50); } assert.fail(`${what}: ${await text(SLIP)}`); };
  const whole = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const b = e?.getBoundingClientRect(); return !!b && b.height > 0 && b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth; })()`);
  const black = () => evalJs('[...document.querySelectorAll(".btn.k, .btn.y")].filter((b) => { const r = b.getBoundingClientRect(); return r.height && r.top < innerHeight && r.bottom > 0; }).map((b) => b.textContent.trim())');
  const paused = () => evalJs('document.querySelector("#e-video").paused');
  const now = () => evalJs('document.querySelector("#e-video").currentTime');
  const firstLine = () => evalJs('[...document.querySelector("#e-doc .ln").querySelectorAll(".w")].map((w) => w.textContent.trim()).join(" ")');
  /** A thumb or the mouse reaches it: it is what stands at its own middle. */
  const reached = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e?.getBoundingClientRect(); return !!r && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`);
  const ticked = () => evalJs(`document.querySelector('${on('skip:result')}').getAttribute('aria-checked')`);
  const load = async (width, height) => { await window_(width, height); await page.go(`#/edit/${ID}`, READY); await sleep(900); };
  const open = async () => { await click(page, '#e-op-open'); await until(`document.querySelector('${on('hear:result')}')`, 'the openings are there'); await sleep(500); };
  /** What stands under his picture while it plays, twenty times a second: [second of his recording, the words of the caption]. */
  const watch = () => evalJs('(() => { window.__cap = []; const look = () => { const v = document.querySelector("#e-video"); if (!v.paused) window.__cap.push([v.currentTime, [...document.querySelectorAll("#e-cap text:not([fill=none])")].map((x) => x.textContent).join(" ").replace(/\\s+/g, " ").trim()]); }; clearInterval(window.__t); window.__t = setInterval(look, 50); })()');
  const seen = () => evalJs('window.__cap');

  await load(1280, 580);

  await t.test('1280 x 580: his video and the three openings are in sight together, with one black button', async () => {
    await shot(page, '1280-before');
    await open();
    await shot(page, '1280-open');
    assert.equal(await whole('#e-preview .phone'), true, 'his video');
    assert.equal(await whole(`${SLIP} .op-slip`), true, 'the slip');
    assert.equal(await whole('#e-vplay'), true);
    assert.deepEqual(await black(), [O.hear]);
    assert.match(await focused(page), /e-op-h/);
    assert.equal(await sideways(page), 0);
  });

  await t.test('Hear it gets the plan, plays the new start, names it, and every caption is of the sentence he hears', async () => {
    await evalJs('document.querySelector("#e-video").currentTime = 6');
    await sleep(300);
    wait = 1500;
    await watch();
    await click(page, on('hear:result'));
    assert.equal(await text(on('hear:result')), O.getting);
    assert.deepEqual(await black(), [O.getting], 'he has not heard it yet');
    await shot(page, '1280-getting');
    await until('!document.querySelector("#e-video").paused', 'it plays');
    wait = 400;
    await sleep(900);
    assert.match(await text(`${SLIP} .op-now`), /You hear “Result first”/);
    await shot(page, '1280-hear');
    assert.deepEqual(await black(), [O.use]);
    await until('document.querySelector("#e-video").paused', 'it ends by itself');
    const all = await seen();
    const starts = WORDS[SENTENCES[MOVED].first].start - 0.2;
    assert.ok(all.length > 40 && all[0][0] >= starts && all[0][0] < starts + 1, `the first look is at ${all[0]}`);
    const wrong = all.filter(([t, caption]) => {
      const said = SENTENCES.find((s) => t > WORDS[s.first].start + 0.1 && t < WORDS[s.last].end - 0.1);
      return caption && said && !caption.toLowerCase().split(' ').every((w) => said.text.toLowerCase().includes(w));
    });
    assert.deepEqual(wrong, []);
    assert.ok(all.some(([, caption]) => caption), 'there are captions');
    assert.ok(all.some(([t]) => t < WORDS[SENTENCES[0].last].end), 'and then his old first sentence');
    await sleep(300);
    assert.ok(Math.abs(await now() - 6) < 0.05, `his video stands at ${await now()} again`);
    assert.equal(app.writes.length, 0);
  });

  await t.test('the place the sentence leaves', async () => {
    await click(page, on('left:result'));
    await until('!document.querySelector("#e-video").paused', 'it plays');
    assert.equal(await text(`${SLIP} .op-now`), O.hearingLeft);
    await click(page, on('left:result'));
    assert.equal(await paused(), true);
  });

  await t.test('Use this opening: his words in the new order, the message in sight, one Undo', async () => {
    const old = await firstLine();
    await click(page, on('use:result'));
    await until('document.querySelector("#e-op-done")', 'it is done');
    await sleep(400);
    assert.equal(await firstLine(), SENTENCES[MOVED].text);
    assert.equal(await whole('#e-op-done'), true);
    await shot(page, '1280-used');
    assert.equal(app.writes.length, 1);
    await click(page, '#e-undo');
    await until('!document.querySelector("#e-op-done")', 'the message goes with it');
    assert.equal(await firstLine(), old);
  });

  await t.test('1280 x 580: "Skip the greeting too" is in sight, heard without the greeting, taken in one change, and one Undo brings it back', async () => {
    await open();
    assert.equal(await ticked(), 'false');
    assert.equal(await whole(on('skip:result')), true, 'the box is in sight');
    assert.equal(await reached(on('skip:result')), true);
    await click(page, on('skip:result'));
    assert.equal(await ticked(), 'true');
    assert.match(await text(`${SLIP} [data-key="result"]`), /Left out: “Namaste doston/);
    assert.equal(await whole(on('skip:result')), true);
    assert.equal(await whole(on('use:result')), true);
    assert.equal(await whole(`${SLIP} .op-slip`), true, 'with what is left out the slip is still whole');
    await shot(page, '1280-skip');
    wait = 300;
    await watch();
    await click(page, on('hear:result'));
    await until('!document.querySelector("#e-video").paused', 'it plays');
    await until('document.querySelector("#e-video").paused', 'it ends by itself');
    const heard = await seen();
    assert.deepEqual(heard.filter(([t]) => t < WORDS[SENTENCES[0].last].end - 0.1), [], 'no second of the greeting is played');
    assert.ok(heard.some(([t]) => t > WORDS[SENTENCES[1].first].start && t < WORDS[SENTENCES[1].last].end), 'and it goes on past the place where it was');
    const [old, wrote] = [await firstLine(), app.writes.length];
    await click(page, on('use:result'));
    await until('document.querySelector("#e-op-done")', 'it is done');
    await sleep(400);
    assert.equal(await text('#e-op-done'), O.usedSkip);
    assert.equal(await whole('#e-op-done'), true);
    assert.equal(await firstLine(), SENTENCES[MOVED].text);
    assert.equal(app.writes.length, wrote + 1, 'one change');
    await click(page, '#e-undo');
    await until('!document.querySelector("#e-op-done")', 'the message goes with it');
    assert.equal(await firstLine(), old);
  });

  await t.test('a sentence of his own, with the keyboard back out again', async () => {
    await open();
    await click(page, on('pick'));
    await shot(page, '1280-pick');
    assert.match(await focused(page), /cancel/);
    await click(page, `.tx .w[data-w="${SENTENCES[4].first + 1}"]`);
    await until(`document.querySelector('${on('hear:own')}')`, 'the fourth strip');
    await sleep(500);
    await shot(page, '1280-own');
    assert.equal(await whole('#e-preview .phone'), true);
    assert.equal(await whole(on('use:own')), true, 'his own choice is in sight');
    assert.match(await focused(page), /hear:own/);
    await key(page, 'Enter');
    await until('!document.querySelector("#e-video").paused', 'it plays');
    await key(page, 'Escape');
    assert.equal(await paused(), true);
    assert.equal(await text(SLIP), '');
    assert.match(await focused(page), /e-op-open/);
  });

  await t.test('1440', async () => {
    await load(1440, 900);
    await open();
    await shot(page, '1440-open');
    assert.deepEqual(await black(), [O.hear]);
    assert.equal(await sideways(page), 0);
  });

  for (const width of [390, 320]) {
    await t.test(`${width}: a thumb reaches everything, nothing goes sideways`, async () => {
      await load(width, width === 390 ? 844 : 640);
      await shot(page, `${width}-before`);
      await open();
      await shot(page, `${width}-open`);
      assert.equal(await sideways(page), 0);
      const small = await evalJs(`[...document.querySelectorAll('${SLIP} button, #e-op-open')].map((b) => [b.textContent.trim(), b.getBoundingClientRect()]).filter(([, r]) => r.height && (r.height < 43.5 || r.width < 43.5)).map(([x, r]) => [x, r.width, r.height])`);
      assert.deepEqual(small, []);
      const cut = await evalJs(`[...document.querySelectorAll('${SLIP} button')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim())`);
      assert.deepEqual(cut, []);
      assert.deepEqual(await evalJs(`(() => { const s = document.querySelector('${SLIP} .op-slip').getBoundingClientRect(); return [...document.querySelectorAll('${SLIP} .op-slip *')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.left < s.left || r.right > s.right + 0.5); }).map((b) => b.textContent.trim()); })()`), [], 'nothing stands over the edge of the slip');
      assert.equal(await whole('#e-op-h'), true, 'the slip begins in sight');
      // Where the page puts the button: its own small move under a mouse pointer (`.btn:hover`) is taken off, a phone has none.
      const place = () => evalJs(`(() => { const b = document.querySelector('${on('hear:result')}'); const r = b.getBoundingClientRect(); const own = new DOMMatrix(getComputedStyle(b).transform); return [Math.round(r.left - own.e), Math.round(r.top + r.height / 2 - own.f)]; })()`);
      const pressed = await place();
      await click(page, on('hear:result'));
      await until('!document.querySelector("#e-video").paused', 'it plays');
      await sleep(500);
      await shot(page, `${width}-hear`);
      const stop = await place();
      assert.ok(stop[0] === pressed[0] && Math.abs(stop[1] - pressed[1]) < 3, `Stop is where he pressed: ${pressed}, now ${stop}`);
      assert.equal(await whole(`${SLIP} .op-now`), true, 'what he hears is said in sight');
      assert.equal(await whole('#e-preview .phone'), true, 'his video is in sight while he hears it');
      await click(page, on('hear:result'));
      await click(page, on('pick'));
      await evalJs('window.scrollBy(0, 200)');
      await shot(page, `${width}-pick`);
      assert.equal(await evalJs(`(() => { const p = document.querySelector('${SLIP} .op-pick p'); const r = p.getBoundingClientRect(); return p.contains(document.elementFromPoint(r.left + 4, r.top + 4)); })()`), true, 'what to do stays in sight');
      await click(page, on('cancel'));
      await top(page);
      await evalJs(`document.querySelector('${on('skip:result')}').scrollIntoView({ block: 'center' })`);
      await sleep(200);
      assert.equal(await reached(on('skip:result')), true, 'a thumb reaches the box');
      await click(page, on('skip:result'));
      assert.equal(await ticked(), 'true');
      assert.equal(await sideways(page), 0);
      assert.equal(await whole(on('use:result')), true, 'and the button under it');
      assert.equal(await reached(on('use:result')), true);
      await shot(page, `${width}-skip`);
      await top(page);
    });
  }
  await page.guards(320);
});
