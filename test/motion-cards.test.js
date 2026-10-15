// Motion cards (the 15 Oct stage in the app): a big date, the rules with the missing one, a
// timeline, what people hand an AI agent, the closing question. Each part comes in on the word he
// says (else spread over the point); what does not fit is reported; clips render at their size.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMotionCard, motionTimes, renderMotionClip, renderMotionStills } from '../src/media/motion-cards.js';
import { probe } from '../src/media/ffmpeg.js';

const COLORS = { background: '#0B1020', surface: '#161E3A', primary: '#7C5CFF', accent: '#22D3EE', text: '#F5F7FF', muted: '#A9B1D6', warning: '#FBBF24', success: '#34D399', danger: '#F87171' };
const FULL = { w: 1080, h: 1920, safe: { x: 72, y: 280, w: 936, h: 1200 }, bottom: 1460 };
const SMALL = { w: 540, h: 960, safe: { x: 36, y: 140, w: 468, h: 600 } };
const RULES = { type: 'rules', title: 'Test ke rules', items: [{ text: 'Login mat karna', word: 'login' }, { text: 'Account mat banana', word: 'account' }, { text: 'Form submit mat karna', word: 'form', missing: true, tag: 'Likha hi nahi tha', tagWord: 'nahi' }] };
const SAID = [{ text: 'login', startRel: 1.0 }, { text: 'mat', startRel: 1.3 }, { text: 'account', startRel: 2.0 }, { text: 'form', startRel: 3.5 }, { text: 'likha', startRel: 4.4 }, { text: 'nahi', startRel: 4.8 }];

test('motionTimes: each rule comes in on its word, the missing one\'s tag on its own word, with a pop and a buzz', () => {
  const t = motionTimes({ spec: RULES, sceneWords: SAID, duration: 7 });
  assert.deepEqual(t.items.map((i) => i.at), [0.95, 1.95, 3.45]);
  assert.equal(t.items[2].tagAt, 4.75);
  assert.equal(t.items[0].tagAt, null);
  assert.deepEqual(t.sounds.map((s) => s.kind), ['pop', 'pop', 'pop', 'buzz']);
});

test('motionTimes: with no words the parts are spread over the point in order; times stay inside it', () => {
  const t = motionTimes({ spec: { ...RULES, items: RULES.items.map(({ word, tagWord, ...it }) => it) }, sceneWords: null, duration: 6 });
  const ats = t.items.map((i) => i.at);
  assert.ok(ats.every((a, k) => k === 0 || a > ats[k - 1]), `in order: ${ats}`);
  assert.ok(ats[0] >= 0.5 && ats.at(-1) <= 6 - 0.3);
  assert.ok(t.items[2].tagAt > ats[2], 'the tag after its rule');
  const short = motionTimes({ spec: { type: 'timeline', events: [{ date: '1', what: 'a' }, { date: '2', what: 'b' }, { date: '3', what: 'c' }], gap: { from: 0, to: 2, text: 'x' } }, duration: 1.2 });
  assert.ok([...short.events.map((e) => e.at), short.gapAt].every((a) => a >= 0.15 && a <= 0.9), JSON.stringify(short));
});

test('motionTimes: access tiles, the hot one turning red after it lands, the warning last', () => {
  const spec = { type: 'access', title: 'x', items: [{ label: 'Email', icon: 'mail' }, { label: 'Card', icon: 'wallet', hot: true }], warn: { text: 'Leak' } };
  const t = motionTimes({ spec, duration: 6 });
  assert.equal(t.items[0].hotAt, null);
  assert.ok(t.items[1].hotAt > t.items[1].at);
  assert.ok(t.warnAt > Math.max(...t.items.map((i) => i.at)));
  assert.equal(t.sounds.filter((s) => s.kind === 'buzz').length, 2);
});

test('a card draws each part only once it has come in; the end card colours its *word*', () => {
  const card = createMotionCard({ spec: RULES, sceneWords: SAID, duration: 7, frame: FULL, colors: COLORS });
  assert.doesNotMatch(card.svgAt(0.5), /Login mat karna/, 'nothing before its word');
  assert.match(card.svgAt(1.5), /Login mat karna/);
  assert.doesNotMatch(card.svgAt(1.5), /LIKHA HI NAHI THA/);
  assert.match(card.svgAt(5.5), /LIKHA HI NAHI THA/);
  const end = createMotionCard({ spec: { type: 'end', question: 'Aap AI ko apne *email* ka access doge?', cta: 'Comment mein batao' }, duration: 4, frame: FULL, colors: COLORS, sources: 'Sources: Anthropic report' });
  assert.match(end.svgAt(3), new RegExp(`<tspan fill="${COLORS.accent}">email</tspan>`));
  assert.match(end.svgAt(3), /Sources: Anthropic report/);
  assert.deepEqual(end.notes, []);
});

test('motionTimes: a big value and the end card come in on their word, else early in the point', () => {
  assert.equal(motionTimes({ spec: { type: 'big', value: '7 Oct', word: 'login' }, sceneWords: SAID, duration: 5 }).at, 0.95);
  assert.equal(motionTimes({ spec: { type: 'big', value: '7 Oct' }, sceneWords: null, duration: 5 }).at, 0.3);
  const end = motionTimes({ spec: { type: 'end', question: 'Aap kya karte?' }, sceneWords: null, duration: 4 });
  assert.deepEqual([end.at, end.sounds.length], [0.2, 1]);
});

test('what does not fit is reported (QC shows it), and the card still draws', () => {
  const long = { type: 'big', value: 'An extremely long value that cannot fit', kicker: 'x' };
  const card = createMotionCard({ spec: long, duration: 3, frame: SMALL, colors: COLORS });
  assert.ok(card.notes.some((n) => /too long/.test(n)), JSON.stringify(card.notes));
  assert.equal(card.frameAt(1).length, SMALL.w * SMALL.h * 4);
  // An end card whose words fit across but not down the card is reported too.
  const low = { w: 1080, h: 600, safe: { x: 70, y: 40, w: 940, h: 200 } };
  const end = createMotionCard({ spec: { type: 'end', question: 'Kya aap apne AI agent ko apna *email*, bank account aur har form de denge?', cta: 'Comment mein batao' }, duration: 3, frame: low, colors: COLORS, sources: 'Sources: Fox · Police' });
  assert.ok(end.notes.some((n) => /too (long|tall)/.test(n)), JSON.stringify(end.notes));
});

test('renderMotionStills and renderMotionClip: frames at the frame\'s size, the clip at its length', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-motion-'));
  try {
    const stills = await renderMotionStills({ dir, prefix: 'p', spec: RULES, sceneWords: SAID, duration: 6, frame: SMALL, colors: COLORS, times: [0.2, 5] });
    assert.equal(stills.files.length, 2);
    const v0 = (await probe(stills.files[0])).streams[0];
    assert.deepEqual([v0.width, v0.height], [540, 960]);
    const clip = await renderMotionClip({ dir, index: 3, spec: { type: 'big', value: '18 July', kicker: 'Test ke dauran', sub: 'raat ko' }, duration: 1.5, frame: SMALL, colors: COLORS });
    assert.equal(path.basename(clip.file), 'motion_3.mp4');
    const info = await probe(clip.file);
    const v = info.streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([v.width, v.height], [540, 960]);
    assert.ok(Math.abs(Number(info.format.duration) - 1.5) < 0.1);
    assert.deepEqual(clip.sounds.map((s) => s.kind), ['pop']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a quote card: the sentence comes in, then the highlighter sweeps it line by line before the point ends', () => {
  const spec = { type: 'quote', text: 'Police said they were told on 7 October 2026, more than two months later.', who: 'Philadelphia police', sourceId: 's2', word: 'police' };
  const said = [{ text: 'police', startRel: 1.2 }, { text: 'bataya', startRel: 2 }];
  const t = motionTimes({ spec, sceneWords: said, duration: 6 });
  assert.equal(t.at, 1.15);
  assert.ok(t.sweepAt > t.at && t.sweepAt + t.sweep <= 6 - 0.3 + 1e-9, `${t.sweepAt} + ${t.sweep}`);
  const card = createMotionCard({ spec, sceneWords: said, duration: 6, frame: FULL, colors: COLORS });
  assert.ok(!card.svgAt(t.sweepAt - 0.05).includes('clip-path'), 'no highlight before the sweep');
  assert.ok(card.svgAt(t.sweepAt + t.sweep).includes('clip-path="url(#qh0)"'), 'highlighted once it has swept');
  assert.match(card.svgAt(5), /— Philadelphia police/);
  assert.deepEqual(card.notes, []);
  const short = motionTimes({ spec, sceneWords: null, duration: 1.2 });
  assert.ok(short.sweepAt + short.sweep <= 1.2 - 0.3 + 1e-9, 'a short point still finishes the sweep');
});
