// Reading the cloud footage check (scripts/creator/inspect-summary.mjs): a missing, partial,
// stale or unparsed result never prints a clean privacy verdict, and a clean one still says that
// only one frame per second was looked at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkResult, describe, summarizeScreen, summarizeTake } from '../scripts/creator/inspect-summary.mjs';

const clean = (t) => ({ t, other_people: false, camera_not_on_speaker: false });

test('a missing result is NEEDS-REVIEW for every sent second, never "none"', () => {
  const check = checkResult({}, { run: 'r1', expected: { take0: 3 } });
  assert.equal(check.ok, false);
  assert.ok(check.problems.some((p) => /no run id/.test(p)));
  assert.ok(check.problems.some((p) => /take0: no answers/.test(p)));
  const s = summarizeTake([], 3, { trusted: check.ok });
  assert.equal(s.verdict, 'needs-review');
  assert.deepEqual(s.fields.other_people.unknown, ['0–3 s']);
  const text = describe({ name: 'take.mp4', kind: 'take', count: 3, summary: s }).join('\n');
  assert.doesNotMatch(text, /: none\b/);
  assert.match(text, /NEEDS-REVIEW/);
  assert.match(text, /UNKNOWN at 0–3 s/);
});

test('an unparsed answer or a non-boolean field is unknown, not "no one else"', () => {
  const frames = [clean(0), { t: 1, raw: 'unparseable answer' }, { t: 2, other_people: 'no', camera_not_on_speaker: false }, clean(3)];
  const s = summarizeTake(frames, 4);
  assert.equal(s.verdict, 'needs-review');
  assert.deepEqual(s.fields.other_people.unknown, ['1–3 s']);
  assert.deepEqual(s.fields.camera_not_on_speaker.unknown, ['1–2 s']);
});

test('partial coverage: answers for 2 of 5 sent frames leave the rest unknown', () => {
  const result = { run: 'r2', frames: { take0: [clean(0), clean(1)] } };
  const check = checkResult(result, { run: 'r2', expected: { take0: 5 } });
  assert.ok(check.problems.includes('take0: 2 of 5 frames answered'));
  const s = summarizeTake(result.frames.take0, 5, { trusted: check.ok });
  assert.equal(s.verdict, 'needs-review');
  assert.deepEqual(s.fields.other_people.unknown, ['2–5 s']);
});

test('a stale result from another run is not trusted even if it looks clean', () => {
  const stale = { run: 'old-run', frames: { take0: [clean(0), clean(1)] } };
  const check = checkResult(stale, { run: 'new-run', expected: { take0: 2 } });
  assert.equal(check.ok, false);
  assert.match(check.problems[0], /belongs to run old-run/);
  assert.equal(summarizeTake(stale.frames.take0, 2, { trusted: check.ok }).verdict, 'needs-review');
});

test('a complete, clean result is only "no flags in the sampled frames", with the 1-fps limit stated', () => {
  const result = { run: 'r3', frames: { take0: [clean(0), clean(1), clean(2)] } };
  const check = checkResult(result, { run: 'r3', expected: { take0: 3 } });
  assert.equal(check.ok, true);
  const s = summarizeTake(result.frames.take0, 3);
  assert.equal(s.verdict, 'no-flags-in-sampled-frames');
  const text = describe({ name: 'take.mp4', kind: 'take', count: 3, summary: s }).join('\n');
  assert.match(text, /not in the sampled frames/);
  assert.match(text, /only 1 frame per second was checked/);
  assert.doesNotMatch(text, /safe/i);
});

test('someone in frame is flagged with its seconds', () => {
  const s = summarizeTake([clean(0), { ...clean(1), other_people: true }, { ...clean(2), other_people: true }, clean(3)], 4);
  assert.equal(s.verdict, 'flagged');
  assert.deepEqual(s.fields.other_people.yes, ['1–3 s']);
});

test('screens: unparsed seconds are UNKNOWN, private stretches flagged, private text never printed', () => {
  const frames = [
    { t: 0, screen: 'ChatGPT settings', private_items: [], key_text: [] },
    { t: 1, raw: 'garbled' },
    { t: 2, screen: 'chat list', private_items: ['Chat with Priya'], key_text: [] },
  ];
  const s = summarizeScreen(frames, 4);
  assert.equal(s.verdict, 'flagged');
  assert.equal(s.unknownCount, 2, 'the unparsed second and the missing 4th second');
  const text = describe({ name: 'screen.mp4', kind: 'screen', count: 4, summary: s }).join('\n');
  assert.match(text, /UNKNOWN \(no usable answer\)/);
  assert.match(text, /PRIVATE: cut/);
  assert.doesNotMatch(text, /Priya/);
  const unflaggedButGaps = summarizeScreen([{ t: 0, screen: 'Settings page', private_items: [] }, { t: 1, raw: 'x' }], 2);
  assert.equal(unflaggedButGaps.verdict, 'needs-review');
});
