// new-reel.mjs: a timeline in, a project out that lints clean (strict), has a scene per beat from the template, a brief per chapter, a sources stub for every spoken number.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newReel } from '../../src/reels/engine/new-reel.mjs';
import { beatWindows, headlineFor, buildBeats } from '../../src/reels/engine/lib/scaffold.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';

const WORDS = ['mera', 'pehla', 'seedha', 'sawaal', 'yahi', 'hai'];
function timeline(units = 16, per = 3.1) {
  const caps = Array.from({ length: units }, (_, i) => {
    const a = +(i * per).toFixed(3);
    const words = WORDS.map((w, k) => ({ t: +(a + 0.25 + k * 0.45).toFixed(3), w: i === 4 && k === 2 ? '375' : w + (k === 5 ? '' : '') }));
    return { a, b: +(a + per).toFixed(3), text: words.map((w) => w.w).join(' '), unit: `u${i}`, words };
  });
  const dur = +(units * per).toFixed(2);
  return { fps: 30, dur, segs: { hook: [0, +(5 * per).toFixed(3)], middle: [+(5 * per).toFixed(3), +(11 * per).toFixed(3)], end: [+(11 * per).toFixed(3), dur] }, ev: {}, caps };
}
const write = (tl) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tl-')), 'timeline.json'); fs.writeFileSync(f, JSON.stringify(tl)); return f; };

test('beatWindows: contiguous from 0 to dur, every window carries >= 2 words, long units are split', () => {
  const w = beatWindows(timeline());
  assert.equal(w[0].a, 0); assert.equal(w[w.length - 1].b, 49.6);
  for (let i = 1; i < w.length; i++) assert.ok(Math.abs(w[i].a - w[i - 1].b) < 1e-9);
  const slow = timeline(3, 7);                                   // 7 s units with words spread over the whole unit: split at a spoken word near the middle
  slow.caps.forEach((u) => u.words.forEach((w, k) => { w.t = +(u.a + 0.25 + k * 1.1).toFixed(3); }));
  const long = beatWindows(slow);
  assert.ok(long.length > 3 && long.every((x) => x.b - x.a <= 4.5), JSON.stringify(long.map((x) => [x.a, x.b])));
});

test('headlineFor: a consecutive run of the unit with the same spoken times, one key (a number wins), a break on long ones', () => {
  const u = timeline().caps[4], h = headlineFor(u, 12.2, 15.5).words;
  assert.ok(h.length >= 2 && h.length <= 6); assert.equal(h.filter((w) => w.key).length, 1); assert.equal(h.find((w) => w.key).w, '375');
  assert.ok(h.filter((w) => w.br).length <= 1);
  h.forEach((w) => assert.ok(u.words.some((x) => x.w === w.w && x.t === w.t)));
});

test('newReel: the draft lints clean in strict mode, renders-ready files exist, a brief per chapter, sources stub lists the spoken number', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nr-')), 'demo');
  const r = newReel({ name: 'demo', timeline: write(timeline()), out: dir, title: 'Demo reel' });
  assert.deepEqual(r.lint.errors, [], JSON.stringify(r.lint.errors.slice(0, 3)));
  assert.ok(r.lint.stats.changesPerMin >= 40 && r.lint.stats.distinctPoses >= 8);
  assert.equal(r.spec.lint.strict, true); assert.deepEqual(Object.keys(r.spec.scenes), r.spec.beats.map((b) => b.id));
  for (const b of r.spec.beats) assert.match(fs.readFileSync(path.join(dir, 'scenes', `${b.id}.js`), 'utf8'), new RegExp(`id: '${b.id}'`));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'briefs')).sort(), ['end.md', 'hook.md', 'middle.md']);
  assert.match(fs.readFileSync(path.join(dir, 'briefs/hook.md'), 'utf8'), /Chapter brief: hook \(0:15\.5 s\)/);
  assert.match(fs.readFileSync(path.join(dir, 'research/sources.md'), 'utf8'), /\| 375 \| TODO source \|/);
  assert.equal(lintSpec(loadSpec(path.join(dir, 'reel.spec.json'))).errors.length, 0);
  assert.throws(() => newReel({ name: 'demo', timeline: write(timeline()), out: dir }), /exists and is not empty/);
});

test('beats get ids from their chapter, alternate paper/dark about 2/3 light, and rotate 8+ distinct poses', () => {
  const b = buildBeats(timeline());
  assert.ok(b.every((x) => /^(hook|middle|end)-\d\d$/.test(x.id)));
  const light = b.filter((x) => x.theme === 'paper').reduce((t, x) => t + x.b - x.a, 0) / 49.6;
  assert.ok(light >= 0.55 && light <= 0.75, `light share ${light}`);
  assert.ok(new Set(b.map((x) => x.pose)).size >= 8);
});

import { mergeChapters } from '../../src/reels/engine/merge.mjs';
test('merge: chapter working copies are merged by time ownership; placeholders, gaps, shared-section edits and missing scenes are refused; template scenes only warn', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-')), 'p');
  const { spec } = newReel({ name: 'p', timeline: write(timeline()), out: dir });
  const c1 = JSON.parse(JSON.stringify(spec)), hook = c1.chapters[0];
  // chapter "hook": retitle a beat, split another in two (new ids), leave the rest
  const i = c1.beats.findIndex((b) => b.a >= hook.a && b.b - b.a > 2.5);
  const b = c1.beats[i], mid = +((b.a + b.b) / 2).toFixed(3);
  c1.beats.splice(i, 1, { ...b, id: b.id + 'a', scene: b.id + 'a', b: mid, events: [] }, { ...b, id: b.id + 'b', scene: b.id + 'b', a: mid, events: [], headline: { words: b.headline.words } });
  c1.scenes[b.id + 'a'] = `scenes/${b.id}a.js`; c1.scenes[b.id + 'b'] = `scenes/${b.id}b.js`; delete c1.scenes[b.id];
  fs.copyFileSync(path.join(dir, 'scenes', `${b.id}.js`), path.join(dir, 'scenes', `${b.id}a.js`)); fs.copyFileSync(path.join(dir, 'scenes', `${b.id}.js`), path.join(dir, 'scenes', `${b.id}b.js`));
  fs.writeFileSync(path.join(dir, 'reel.hook.spec.json'), JSON.stringify(c1));
  const r = mergeChapters(dir);
  assert.ok(r.ok, JSON.stringify(r.problems)); assert.ok(r.notes.some((n) => n.includes(`${b.id}a: new beat`)) && r.notes.some((n) => n.includes('middle: no working copy')));
  assert.ok(r.warnings.some((w) => /unmodified template/.test(w)));
  assert.equal(r.wrote, false); mergeChapters(dir, { write: true });
  const master = JSON.parse(fs.readFileSync(path.join(dir, 'reel.spec.json'), 'utf8'));
  assert.ok(master.beats.some((x) => x.id === b.id + 'a') && !master.beats.some((x) => x.id === b.id) && !master.scenes[b.id] && fs.existsSync(path.join(dir, 'reel.spec.skeleton.json')));
  // refusals
  const bad = JSON.parse(JSON.stringify(c1)); bad.beats[0].scene = '_placeholder'; bad.beats[2].a += 0.3; bad.title = 'changed'; bad.scenes.ghost = 'scenes/ghost.js'; bad.beats[1].scene = 'ghost';
  fs.writeFileSync(path.join(dir, 'reel.hook.spec.json'), JSON.stringify(bad));
  const rb = mergeChapters(dir); const msg = rb.problems.join(' | ');
  assert.equal(rb.ok, false); assert.match(msg, /still a placeholder/); assert.match(msg, /gap\/overlap/); assert.match(msg, /shared section "title"/); assert.match(msg, /scene ghost: file scenes\/ghost\.js does not exist/);
  assert.throws(() => mergeChapters(dir, { write: true }), /not written/);
});
