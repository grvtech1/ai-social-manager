// Editor v2 on review 104's real takes (golden): the story chosen line by line (choose.js), then cut on his real sound
// levels (cut.js; test/fixtures/edit-104-levels.json holds loudness only). Every word of every kept line keeps its
// sound; his stumble "ki kya hua hai", his slip "ka case" and his afterthought "form ko" are out; so are the two
// hesitations the recogniser hid inside stretched words ("system [aaa] ne", "tip form [.] bhi") and the false start
// hidden in "Anthropic". The length lands where the hand edit he approved did.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory } from '../src/edit/choose.js';
import { FPS, cutPiece, onFrames, speechGate, stretched } from '../src/edit/cut.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
const LV = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104-levels.json', import.meta.url), 'utf8'));
const levelsOf = (take) => Float64Array.from(new Int8Array(Buffer.from(LV.takes[take], 'base64')));

function cutAll() {
  const lines = scriptLines({ scenes: FX.scenes });
  const plan = chooseStory(lines, FX.takes.map((t) => ({ id: t.id, words: t.words.flatMap((w) => tokensOf(w.w).map((tk) => ({ t: tk, s: w.s, e: w.e }))) })));
  const byId = Object.fromEntries(plan.lines.map((l) => [l.id, l]));
  // Which layout each line had in 104 (his face, or B-roll over it): the pause rule follows it.
  const modeAt = (take, t) => FX.handPieces.find((p) => p.take === take && t >= p.from - 1.2 && t <= p.to)?.mode ?? 'face';
  const levels = Object.fromEntries(FX.takes.map((t) => [t.id, levelsOf(t.id)]));
  const kept = {};
  const cuts = [];
  for (const pc of plan.pieces) {
    const off = LV.offsets[pc.take];
    const words = FX.takes.find((t) => t.id === pc.take).words.map((w) => ({ text: tokensOf(w.w).join(' '), s: w.s + off, e: w.e + off }));
    const shift = (c) => ({ ...c, start: c.start + off, end: c.end + off });
    const r = cutPiece({ start: pc.start + off, end: pc.end + off, cutouts: pc.cutouts.map((c) => ({ ...shift(c), ...(c.alt ? { alt: shift(c.alt) } : {}) })) }, words, levels[pc.take], {
      lines: pc.lineIds.map((id) => ({ id, start: byId[id].start + off, end: byId[id].end + off })),
      modeOf: (id) => modeAt(pc.take, byId[id].start),
    });
    assert.equal(r.note, undefined, `${pc.lineIds[0]}: ${r.note}`);
    kept[pc.take] ??= new Set();
    for (const s of onFrames(r.segments, { levels: levels[pc.take], gate: speechGate(levels[pc.take]) })) for (let f = s.f0; f < s.f1; f += 1) kept[pc.take].add(f);
    cuts.push(...r.cuts.map((c) => ({ ...c, take: pc.take })));
  }
  return { plan, kept, cuts, levels };
}

test('cut 104: every word of every kept line keeps its sound', () => {
  const { plan, kept, levels } = cutAll();
  const lost = [];
  for (const l of plan.lines.filter((x) => x.status === 'kept')) {
    const off = LV.offsets[l.take];
    const lv = levels[l.take];
    const gate = speechGate(lv);
    const cutWords = plan.pieces.flatMap((p) => p.cutouts.flatMap((c) => [c, c.alt].filter(Boolean)));
    for (const w of FX.takes.find((t) => t.id === l.take).words.filter((x) => x.s >= l.start - 0.01 && x.e <= l.end + 0.01)) {
      if (cutWords.some((c) => w.s >= c.start - 0.01 && w.e <= c.end + 0.01)) continue;
      const [f0, f1] = [Math.floor((w.s + off) * FPS), Math.ceil((w.e + off) * FPS)];
      let quiet = 0;
      let longest = 0;
      for (let i = Math.round((w.s + off) * 100); i < Math.round((w.e + off) * 100); i += 1) { quiet = lv[i] < gate ? quiet + 1 : 0; longest = Math.max(longest, quiet); }
      // A word the recogniser stretched (or one with a long silence in its span) needs only some of its span.
      const need = stretched({ text: tokensOf(w.w).join(' '), s: w.s, e: w.e }) || longest >= 30 ? Math.ceil(0.15 * FPS) : Math.ceil((f1 - f0) / 2);
      let k = 0;
      for (let f = f0; f < f1; f += 1) if (kept[l.take].has(f)) k += 1;
      if (k < need) lost.push(`${l.id} "${w.w}" ${w.s}`);
    }
  }
  assert.deepEqual(lost, []);
});

test('cut 104: the last line ends with all of "ko" and its decay, and none of "chalo" (19 Oct, end to end on his takes)', () => {
  const { kept, levels } = cutAll();
  const T3 = 'VID_20261017_094749011';
  const gate = speechGate(levels[T3]);
  // On the take's clock: "ko" rings to 37.17 s, decays below the gate at 37.22 s, quiet to 37.28 s; "chalo" 37.29 s.
  // The transcript's edge (37.19 s) cut it inside the decay; the sound now decides.
  const frame = (t) => Math.floor(t * FPS);
  assert.ok(kept[T3].has(frame(37.21)), 'the decay of "ko" is kept');
  const lastKept = Math.max(...[...kept[T3]].filter((f) => f < frame(38)));
  assert.ok((lastKept + 1) / FPS <= 37.3 + 1e-9, `the cut is before "chalo" sounds: last kept frame ends ${((lastKept + 1) / FPS).toFixed(3)} s`);
  assert.ok(levels[T3][Math.round(37.24 * 100)] < gate, 'the fixture holds the quiet the cut lands in');
});

test('cut 104: the stumble, the slip, the afterthought and the hidden hesitations are out; the length is the hand edit\'s', () => {
  const { kept, cuts, levels } = cutAll();
  const T1 = 'VID_20261017_094330507';
  const T2 = 'VID_20261017_094540185';
  assert.deepEqual(cuts.map((c) => c.text).sort(), ['form ko', 'ka case', 'ki kya hua hai'], 'the repeat slip is cut as "ka case", between its real quiet moments');
  const slip = cuts.find((c) => c.text === 'ka case');
  assert.ok(Math.abs(slip.start - (49.86 + LV.offsets[T1])) < 0.06 && Math.abs(slip.end - (50.2 + LV.offsets[T1])) < 0.06, `"ka case" at ${slip.start}-${slip.end}`);
  // Sound (WhisperX clock) that must not be in the video: [take, from, to, what].
  const out = [[T1, 16.43, 17.0, 'ki kya hua'], [T1, 18.99, 19.07, 'hai (of ki kya hua hai)'], [T1, 49.87, 50.15, 'ka case'], [T2, 67.15, 68.0, 'form ko'],
    [T2, 64.11, 65.15, 'system [aaa] ne'], [T1, 53.67, 53.77, 'tip form [.] bhi'], [T1, 22.6, 23.03, 'the false start in Anthropic'], [T2, 9.53, 10.12, 'the sound hidden in hua?']];
  for (const [take, a, b, what] of out) {
    const off = LV.offsets[take];
    const gate = speechGate(levels[take]);
    let leaked = 0;
    for (let f = Math.ceil((a + off) * FPS); f < Math.floor((b + off) * FPS); f += 1) if (kept[take].has(f) && levels[take][Math.round(f / FPS * 100) + 1] >= gate) leaked += 1;
    assert.equal(leaked, 0, `${what}: ${leaked} frame(s) of its sound kept`);
  }
  const seconds = Object.values(kept).reduce((t, s) => t + s.size, 0) / FPS;
  // The hand edit: 84.5 s of speech plus 3.5 s of gaps between its pieces; the engine keeps his pauses inside a piece.
  assert.ok(seconds > 84 && seconds < 91, `speech kept: ${seconds.toFixed(1)} s`);
});
