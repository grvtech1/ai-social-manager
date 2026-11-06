// R4-V2 P3-B2 browser test (integration worktree only; the merge captain runs it): pp-player in a REAL browser with the real stylesheet.
// The media is a small stand-in object (the app has no video file in a throw-away data folder), so what Chrome verifies is the part that
// needs a browser: the real <input type=range> (a real ArrowRight steps it by half a second), real clicks and keys on the buttons,
// the SVG ticks landing where the time says, 44 px targets, no sideways overflow on a phone, and the non-colour cues (underline on the
// playing step, dashed edge on an accepted check). The plan's measured case: seek by a check sets the slider to 31 s and it is still Step 2.
// A real <video> is mounted once to check that it is created and fits. Playing a real file is NOT covered here.
// Run (PowerShell, from the integration worktree): node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-player-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootWidgets, widgetsSkip as skip } from './v2-widgets-harness.mjs';

let booting = null;
const page = () => (booting ??= bootWidgets());
test.after(async () => { if (booting) await (await booting).close(); });

const DRAWN = 'document.getElementById("view") && !document.getElementById("view").hasAttribute("aria-busy") && document.getElementById("view").children.length > 0';

// ---- functions that run IN THE PAGE ----
const mount = async (opts) => {
  const { createPlayer } = await import('/v2/ui/pp-player.js');
  document.getElementById('t-fixture')?.remove();
  const f = document.createElement('div');
  f.id = 't-fixture';
  document.getElementById('view').append(f);
  class Stand extends EventTarget {
    constructor() { super(); Object.assign(this, { currentTime: 0, duration: 80, paused: true, ended: false, plays: 0, pauses: 0 }); }
    play() { this.plays += 1; this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
    pause() { this.pauses += 1; this.paused = true; this.dispatchEvent(new Event('pause')); }
  }
  window.__media = new Stand();
  const labels = { play: 'Play', pause: 'Pause', seek: 'Video position', of: 'of', chapters: 'Steps', warnings: 'Checks', accepted: 'Accepted' };
  const chapters = [{ at: 0, label: 'Step 1' }, { at: 20, label: 'Step 2' }, { at: 50, label: 'Step 3' }];
  const warnings = [{ id: 'w1', at: 31, label: 'Face is small', state: 'open' }, { id: 'w2', at: 62, label: 'Audio is quiet', state: 'open' }];
  window.__player = createPlayer({ ...(opts?.realVideo ? { video: { duration: 80 } } : { media: window.__media }), chapters, warnings, labels });
  f.append(window.__player.el);
  return true;
};
const state = () => {
  const r = document.querySelector('.pp-player__range');
  return {
    value: r.value,
    text: r.getAttribute('aria-valuetext'),
    time: document.querySelector('.pp-player__time').textContent,
    plays: window.__media.plays,
    pauses: window.__media.pauses,
    mode: document.querySelector('.pp-player').dataset.state,
    current: [...document.querySelectorAll('.pp-player__chapter')].map((b) => b.getAttribute('aria-current')),
  };
};
const rectOf = (selector) => {
  const e = document.querySelector(selector);
  if (!e) return null;
  e.scrollIntoView({ block: 'center', inline: 'center' }); // the player sits below the Today page: a real mouse click only lands on what is inside the window
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
};

test('player: the slider moves in half seconds, with a spoken value, when a real key is pressed on it', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(mount);
  const first = await p.run(state);
  assert.deepEqual([first.value, first.text, first.time], ['0', '0:00 of 1:20, Step 1', '0:00 / 1:20']);
  assert.deepEqual(await p.evalJs('["min","max","step"].map((a) => document.querySelector(".pp-player__range").getAttribute(a))'), ['0', '80', '0.5']);
  await p.evalJs('document.querySelector(".pp-player__range").focus()');
  await p.press('ArrowRight');
  assert.equal((await p.run(state)).value, '0.5', 'one press = half a second');
  await p.press('End');
  const end = await p.run(state);
  assert.deepEqual([end.value, end.text], ['80', '1:20 of 1:20, Step 3']);
  await p.press('Home');
  assert.equal((await p.run(state)).value, '0');
});

test('player: seek by a check sets the slider to 31 s and it is still Step 2 (the plan\'s measured case)', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(mount);
  const warning = await p.run(rectOf, '.pp-player__warning');
  await p.click(warning.x, warning.y);
  await p.wait('document.querySelector(".pp-player__range").value === "31"');
  const s = await p.run(state);
  assert.deepEqual([s.text, s.time, s.current], ['0:31 of 1:20, Step 2', '0:31 / 1:20', [null, 'true', null]]);
});

test('player: Space plays and pauses from the slider; on the Play button it is that button\'s own click (one toggle)', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(mount);
  await p.evalJs('document.querySelector(".pp-player__range").focus()');
  await p.press(' ');
  let s = await p.run(state);
  assert.deepEqual([s.plays, s.mode], [1, 'playing']);
  assert.equal(await p.evalJs('document.querySelector(".pp-player__play").getAttribute("aria-label")'), 'Pause');
  await p.press(' ');
  s = await p.run(state);
  assert.deepEqual([s.pauses, s.mode], [1, 'paused']);
  await p.evalJs('document.querySelector(".pp-player__play").focus()');
  await p.press(' ');
  s = await p.run(state);
  assert.deepEqual([s.plays, s.pauses], [2, 1], 'exactly one more play: Space on a button is not handled twice');
});

test('player: ticks stand where the time says; the steps and the checks are buttons of at least 44 px', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(mount);
  const g = await p.evalJs(`(() => {
    const svg = document.querySelector('.pp-player__ticks').getBoundingClientRect();
    const line = document.querySelector('.pp-player__tick--warning').getBoundingClientRect();
    const small = [...document.querySelectorAll('.pp-player__play, .pp-player__chapter, .pp-player__warning')].map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, w: Math.round(r.width), h: Math.round(r.height) }; }).filter((r) => r.w < 44 || r.h < 44);
    return { at: (line.left + line.width / 2 - svg.left) / svg.width, ticks: document.querySelectorAll('.pp-player__tick').length, small, overflow: document.documentElement.scrollWidth - innerWidth };
  })()`);
  assert.ok(Math.abs(g.at - 31 / 80) < 0.015, `the first check is drawn at ${(g.at * 100).toFixed(1)} % (31 s of 80 s = 38.75 %)`);
  assert.equal(g.ticks, 5);
  assert.deepEqual(g.small, []);
  assert.ok(g.overflow <= 0, `no sideways overflow on the phone (${g.overflow} px)`);
});

test('player: the playing step is underlined and an accepted check has a dashed edge and says so (not colour alone)', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today');
  await p.wait(DRAWN);
  await p.run(mount);
  const cues = await p.evalJs(`(() => {
    window.__player.setWarnings([{ id: 'w1', at: 31, label: 'Face is small', state: 'ok' }, { id: 'w2', at: 62, label: 'Audio is quiet', state: 'open' }]);
    const current = getComputedStyle(document.querySelector('.pp-player__chapter[aria-current="true"]'));
    const ok = document.querySelector('.pp-player__warning[data-state="ok"]');
    const open = document.querySelector('.pp-player__warning[data-state="open"]');
    return { underline: current.textDecorationLine, okStyle: getComputedStyle(ok).borderTopStyle, openStyle: getComputedStyle(open).borderTopStyle, okText: ok.textContent.includes('Accepted') };
  })()`);
  assert.deepEqual(cues, { underline: 'underline', okStyle: 'dashed', openStyle: 'solid', okText: true });
});

test('player: a real <video> is created for a given video, fits its column, and has no native controls', { skip, timeout: 120_000 }, async () => {
  const p = await page();
  await p.open('#/today', { width: 390 });
  await p.wait(DRAWN);
  await p.run(mount, { realVideo: true });
  const v = await p.evalJs(`(() => { const v = document.querySelector('.pp-player__video'); const col = document.querySelector('.pp-player').getBoundingClientRect(); return { tag: v?.tagName, controls: v?.controls, width: Math.round(v?.getBoundingClientRect().width ?? 0), column: Math.round(col.width), preload: v?.preload }; })()`);
  assert.deepEqual([v.tag, v.controls, v.preload], ['VIDEO', false, 'metadata']);
  assert.ok(v.width <= v.column, 'the video fits its column');
});
