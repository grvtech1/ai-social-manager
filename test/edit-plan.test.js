// Editor v2, the joined clip planned (src/edit/plan.js) on review 104's real takes: the pieces in the script's
// order with a pause from his own room between them, every word and line placed on the joined clock, each point's
// start (marker) and the picture's cuts; speed scales it all and the join's frame counts add up exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory } from '../src/edit/choose.js';
import { FPS, scaledRules } from '../src/edit/cut.js';
import { buildEdit, partFrames } from '../src/edit/plan.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
const LV = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104-levels.json', import.meta.url), 'utf8'));
const levelsOf = (take) => Float64Array.from(new Int8Array(Buffer.from(LV.takes[take], 'base64')));

function edit104(opts = {}) {
  const lines = scriptLines({ scenes: FX.scenes });
  const words = Object.fromEntries(FX.takes.map((t) => [t.id, t.words.map((w) => ({ text: tokensOf(w.w).join(' '), start: w.s, end: w.e }))]));
  const story = chooseStory(lines, FX.takes.map((t) => ({ id: t.id, words: words[t.id].flatMap((w) => tokensOf(w.text).map((tk) => ({ t: tk, s: w.start, e: w.end }))) })));
  const modes = Object.fromEntries(FX.scenes.map((s) => [s.id, ['hook', 'access'].includes(s.id) ? 'face' : 'broll']));
  const takes = Object.fromEntries(FX.takes.map((t) => [t.id, { words: words[t.id], offset: LV.offsets[t.id], levels: levelsOf(t.id) }]));
  return { story, edit: buildEdit({ plan: story, takes, modeOfScene: (id) => modes[id], sceneOrder: FX.scenes.map((s) => s.id), ...opts }) };
}

test('plan 104: parts in order with exact frame counts; words, lines, points and cuts on the joined clock', () => {
  const { story, edit } = edit104();
  const frames = edit.segments.reduce((t, s) => t + s.frames, 0);
  assert.equal(edit.seconds, Math.round((frames / FPS) * 1000) / 1000);
  for (const s of edit.segments) assert.equal(s.frames, s.f1 - s.f0, 'at 1x a part keeps its frames');
  // Parts of one take never share a frame.
  const used = new Map();
  for (const s of edit.segments) for (let f = s.f0; f < s.f1; f += 1) { const k = `${s.takeId}:${f}`; assert.ok(!used.has(k), `frame ${k} used twice`); used.set(k, 1); }
  // Words in order and inside the clip.
  edit.words.forEach((w, i) => { assert.ok(w.end >= w.start && w.start >= 0 && w.end <= edit.seconds + 1e-6); if (i) assert.ok(w.start >= edit.words[i - 1].start - 1e-6, `word ${i} out of order`); });
  assert.ok(!edit.words.some((w) => /^ka case$/.test(w.text)), 'cut-out words are not in the transcript');
  // Every kept line lands once, in the script's order.
  const kept = story.lines.filter((l) => l.status === 'kept').map((l) => l.id);
  assert.deepEqual(edit.lines.map((l) => l.id), kept);
  edit.lines.forEach((l, i) => { if (i) assert.ok(l.start >= edit.lines[i - 1].end - 0.05, `${l.id} starts before ${edit.lines[i - 1].id} ends`); });
  // Six points after the first have lines (the closing ask was never recorded): six markers, rising, each before its point's first line.
  assert.equal(edit.markers.length, 6);
  edit.markers.forEach((m, i) => { if (i) assert.ok(m > edit.markers[i - 1]); });
  const firstLineOf = (sceneId) => edit.lines.find((l) => l.sceneId === sceneId);
  ['when', 'form', 'rules', 'spam', 'police', 'access'].forEach((id, i) => assert.ok(edit.markers[i] <= firstLineOf(id).start + 1e-6 && edit.markers[i] > firstLineOf(id).start - 0.6, `${id}: marker ${edit.markers[i]} vs line ${firstLineOf(id).start}`));
  // The picture cuts where parts meet; pieces have his room between them.
  assert.equal(edit.cuts.length, edit.segments.length - 1);
  assert.ok(edit.pieces.slice(0, -1).every((p) => p.gapAfter >= 0.1 && p.gapAfter <= 0.3 + 1e-6), JSON.stringify(edit.pieces.map((p) => p.gapAfter)));
  assert.ok(edit.seconds > 86 && edit.seconds < 94, `${edit.seconds} s`);
});

test('plan 104: at 1.05x the clip is that much shorter and every part keeps its rounded share', () => {
  const base = edit104().edit;
  const fast = edit104({ speed: 1.05 }).edit;
  assert.equal(fast.speed, 1.05);
  for (const s of fast.segments) assert.equal(s.frames, partFrames(s.f0, s.f1, 1.05));
  assert.ok(Math.abs(fast.seconds - base.seconds / 1.05) < 0.02 * fast.segments.length / FPS + 0.5, `${fast.seconds} vs ${base.seconds / 1.05}`);
  fast.markers.forEach((m, i) => { assert.ok(m > 0 && m < fast.seconds, `marker ${m} inside the clip`); if (i) assert.ok(m > fast.markers[i - 1]); });
  for (const l of fast.lines) assert.ok(l.end <= fast.seconds + 1e-6, `${l.id} ends inside the clip`);
  assert.equal(edit104({ speed: 1.3 }).edit.speed, 1.05, 'never faster than 1.05');
  assert.equal(edit104({ speed: 0.8 }).edit.speed, 1, 'never slower than as recorded');
});

test('pauses per layout: one number scales both; a face and a B-roll scale each move only their own pauses', () => {
  assert.deepEqual(scaledRules(1.2), scaledRules({ face: 1.2, broll: 1.2 }));
  const r = scaledRules({ face: 1.2, broll: 0.8 });
  assert.ok(Math.abs(r.face.keep - 0.36) < 1e-9 && Math.abs(r.broll.keep - 0.176) < 1e-9, JSON.stringify(r));
  const clamped = scaledRules({ broll: 3 });
  assert.ok(Math.abs(clamped.broll.keep - 0.22 * 1.4) < 1e-9 && clamped.face.keep === 0.3, 'never past x1.4; a layout not named stays as it is');
  // On 104's takes: B-roll pauses shorter shortens the clip; his face too, more still; x1 each is the plain plan.
  const base = edit104().edit;
  assert.equal(edit104({ pauseScale: { face: 1, broll: 1 } }).edit.seconds, base.seconds);
  const broll = edit104({ pauseScale: { face: 1, broll: 0.6 } }).edit;
  const face = edit104({ pauseScale: { face: 0.6, broll: 1 } }).edit;
  const both = edit104({ pauseScale: 0.6 }).edit;
  assert.ok(broll.seconds < base.seconds && face.seconds < base.seconds, `${broll.seconds} / ${face.seconds} vs ${base.seconds}`);
  assert.ok(both.seconds < broll.seconds && both.seconds < face.seconds, `${both.seconds}`);
  // Never a kept pause under 0.13 s (102's rushed 0.12 s), whatever the layouts' scales.
  assert.ok(both.pieces.slice(0, -1).every((p) => p.gapAfter >= 0.13), JSON.stringify(both.pieces.map((p) => p.gapAfter)));
});

test('captions 104: every script word of every kept line, in his spelling, timed by what he was heard saying', async () => {
  const { heardCaptionWords } = await import('../src/edit/captions.js');
  const { edit } = edit104();
  const per = heardCaptionWords({ scenes: FX.scenes, lines: edit.lines, words: edit.words });
  assert.equal(per.length, FX.scenes.length);
  assert.equal(per.at(-1), null, 'the closing ask was never recorded: no captions for it');
  const hook = per[0];
  assert.deepEqual(hook.slice(0, 10).map((w) => w.text), ['AI', 'ne', 'police', 'ko', 'murder', 'case', 'mein', 'jhoothi', 'tips', 'di.'], 'the script\'s own words and spelling');
  // Each word sits on the joined clock where he said it: "jhoothi" at the heard "jhuthi".
  const heardJ = edit.words.find((w) => /jh[ou]+th?i/.test(w.text));
  const shownJ = hook.find((w) => w.text === 'jhoothi');
  assert.ok(Math.abs(shownJ.start - heardJ.start) < 0.01, `${shownJ.start} vs ${heardJ.start}`);
  // In order, inside their line, never going back, across the whole video.
  const all = per.filter(Boolean).flat();
  all.forEach((w, i) => { assert.ok(w.end >= w.start); if (i) assert.ok(w.start >= all[i - 1].start - 1e-6, `"${w.text}" goes back`); });
  // "personal cheez" (heard as "partner CJ") is captioned as written.
  const access = per[FX.scenes.findIndex((s) => s.id === 'access')];
  const i = access.findIndex((w) => w.text === 'personal');
  assert.ok(i > 0 && access[i + 1].text === 'cheez', access.map((w) => w.text).join(' '));
  assert.ok(access[i].start > access[i - 1].start && access[i + 1].start < access[i + 2].start + 1e-6);
});

test('captions: words that took one heard word share its time, and no caption word starts before the one before it ends', async () => {
  const { heardCaptionWords } = await import('../src/edit/captions.js');
  const scenes = [{ id: 's', narration: 'Ye AI generated video hai.' }];
  const lines = [{ id: 's:1', sceneId: 's', start: 0, end: 1.6 }];
  const words = [{ text: 'ye', start: 0, end: 0.2 }, { text: 'AI-generated', start: 0.25, end: 1.0 }, { text: 'video', start: 0.95, end: 1.4 }, { text: 'hai', start: 1.45, end: 1.6 }];
  const [shown] = heardCaptionWords({ scenes, lines, words });
  assert.deepEqual(shown.map((x) => x.text), ['Ye', 'AI', 'generated', 'video', 'hai.']);
  const [ai, gen, video] = shown.slice(1, 4);
  assert.ok(ai.start === 0.25 && ai.end < gen.end && gen.start >= ai.end - 1e-9, `AI ${ai.start}-${ai.end}, generated ${gen.start}-${gen.end}`);
  assert.ok(Math.abs(gen.end - 1.0) < 1e-9);
  assert.ok(video.start >= gen.end - 1e-9, 'the heard words overlapped (0.95 < 1.0): the caption words do not');
  shown.forEach((x, i) => { if (i) assert.ok(x.start >= shown[i - 1].end - 1e-9); });
});

test('what nobody understood is a line of the joined clip with its time, but no heard word of it', () => {
  const words = [['phir', 1, 1.4], ['(not understood)', 2, 9], ['dekho', 9.2, 9.6]].map(([text, start, end], i) => ({ text, start, end, ...(i === 1 ? { unheard: true } : {}) }));
  const levels = new Float64Array(1200).fill(-70).fill(-20, 100, 140).fill(-20, 200, 500).fill(-20, 600, 900).fill(-20, 920, 960);
  const lines = words.map((w, i) => ({ id: `a:${i + 1}`, sceneId: 'a', status: 'kept', take: 't', start: w.start, end: w.end, text: `${w.text}.` }));
  const edit = buildEdit({ plan: { lines, pieces: [{ take: 't', start: 1, end: 9.6, lineIds: lines.map((l) => l.id), cutouts: [] }] }, takes: { t: { words, levels, offset: 0 } }, modeOfScene: () => 'broll' });
  assert.deepEqual(edit.words.map((w) => w.text), ['phir', 'dekho']);
  assert.deepEqual(edit.lines.map((l) => l.text), ['phir.', '(not understood).', 'dekho.']);
  assert.ok(Math.abs(edit.lines[1].end - edit.lines[1].start - 7) < 0.05, 'all of its 7 s are in the clip');
});
