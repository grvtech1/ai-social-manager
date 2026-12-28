// Polish P1: a check that warns or stops says the fault, never the sentence of a check that passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_NAMES, FAULT_NAMES, faultText } from '../public/v5/strings/checks.js';
import { CHECK_CLASSES } from '../src/qc/check-classes.js';
import { metricRows } from '../src/qc/media-metrics.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';

const metricIds = metricRows({ video: { ok: false, reason: 'x' }, audio: { ok: false, reason: 'x' }, lane: 'B' }).map((r) => r.id);

test('every check the server can raise has its own words for the fault', () => {
  for (const id of [...Object.keys(CHECK_CLASSES), ...metricIds]) {
    assert.ok(Object.hasOwn(FAULT_NAMES, id), `${id} has no fault wording`);
    assert.notEqual(FAULT_NAMES[id], CHECK_NAMES[id], `${id} says the passed sentence for its fault`);
    assert.doesNotMatch(FAULT_NAMES[id], /[\u2013\u2014{}]/, id);
  }
});

test('what the server measured stands in the line: how long, or after how long', () => {
  const said = (id, detail) => faultText({ id, detail });
  assert.equal(said('critic.static_stretch', 'longest static stretch 4.20 s (3.10 s to 7.30 s).'), 'The picture stays the same for 4.2 s');
  assert.equal(said('critic.static_stretch', 'first new visual at 5.00 s.'), 'The first new picture comes late');
  assert.equal(said('motion.still_run', 'The longest frozen stretch is 3.0 s (wanted: 2 s or less).'), 'A part stands still for 3 s');
  assert.equal(said('audio.silence', '2 silence(s) longer than 1.6s (max 2.3s).'), 'A silent gap of 2.3 s');
  assert.equal(said('critic.first_word', 'The first word starts at 850 ms (target: under 300 ms).'), 'The first word comes only after 0.9 s');
  assert.equal(said('video.black_frames', '1.2 s of black picture, the first at 3.4 s (4% of the video).'), '1.2 s of black picture');
  assert.equal(said('critic.word_ends', 'Speech stops dead at 9.80 s (300 ms of speech, then silence).'), 'A word may be cut off');
});

test('the one row of picture numbers names the numbers that missed, not the row', () => {
  const detail = 'Needs work: The longest frozen stretch is 3.5 s (wanted: 2 s or less).\nOK: Average motion is 9.0 (wanted: 3 or more).\nNeeds work: 4.0 changes a minute (wanted: 12 or more).';
  const metrics = { 'motion.mean': 'pass', 'motion.still_run': 'warn', 'cuts.per_min': 'warn' };
  assert.equal(faultText({ id: 'quality.numbers', detail, metrics }), `A part stands still for 3.5 s. ${FAULT_NAMES['cuts.per_min']}`);
  assert.equal(faultText({ id: 'quality.numbers', detail }), FAULT_NAMES['quality.numbers']);
});

test('Check writes warnings and faults as faults, and passed checks and his own checks as before', () => {
  const qc = { id: 'q', render_id: 'r1', result: 'warn', checks: [
    { id: 'video.format', status: 'pass' }, { id: 'critic.word_ends', status: 'warn', detail: 'SERVER-DETAIL' },
    { id: 'video.duration', status: 'fail' }, { id: 'creator.visuals', status: 'manual' }, { id: 'brand.new', status: 'warn' },
  ] };
  const m = reviewModel({ item: { id: 'c', state: 'review_required', current_version_id: 'v' }, version: { id: 'v', package: {} }, render: { id: 'r1', status: 'succeeded' }, qc, approvals: [], posts: [], urls: {} }, { now: 0, tz: 'UTC' });
  const names = Object.fromEntries(m.groups.flatMap((g) => g.checks.map((c) => [c.id, c.name])));
  assert.equal(names['critic.word_ends'], FAULT_NAMES['critic.word_ends']);
  assert.equal(names['video.duration'], FAULT_NAMES['video.duration']);
  assert.equal(names['video.format'], CHECK_NAMES['video.format']);
  assert.equal(names['creator.visuals'], CHECK_NAMES['creator.visuals']);
  assert.equal(names['brand.new'], 'A check with no description yet');
  assert.ok(!JSON.stringify(m).includes('SERVER-DETAIL'), 'the server’s sentence is never shown');
});
