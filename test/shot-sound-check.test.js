// The check of a made sound pair (src/reels/shot-sound-check.js): the stem WAV and its receipt are judged against the cues that were asked for, before the job
// says "sound ready" and again before the shot is saved. Pure: bytes in, an answer out. The pair here is built by the test; the real engine is in shot-sound-producer.test.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256 } from '../src/core/util.js';
import { canonicalJson } from '../src/looks/shot-manifest.js';
import { SOUND_LIMITS, checkSoundPair } from '../src/reels/shot-sound-check.js';
import { pair, wavOf } from './shot-sound-helpers.js';
const check = (p, over = {}) => checkSoundPair({ wav: p.wav, receipt: p.bytes, asked: p.asked, ...over });
const rebuilt = (p, change) => {
  const receipt = structuredClone(p.receipt);
  change(receipt);
  return { ...p, receipt, bytes: Buffer.from(canonicalJson(receipt), 'utf8') };
};

test('a good pair is accepted: ready, with the three events the manifest keeps', () => {
  const p = pair();
  const r = check(p);
  assert.equal(r.state, 'ready');
  assert.deepEqual(r.events, [{ id: 'guide', frame: 24, t: 0.8, kind: 'event' }, { id: 'seat', frame: 54, t: 1.8, kind: 'event' }, { id: 'latch', frame: 60, t: 2, kind: 'event' }]);
  assert.equal(r.stemSha256, sha256(p.wav));
  assert.equal(r.receiptSha256, sha256(p.bytes));
});

test('a sample that could not be loaded is a labelled replacement: state "fallback", still accepted', () => {
  const r = check(pair({ fallback: true }));
  assert.equal(r.state, 'fallback');
});

test('the WAV must be PCM 16-bit stereo, 48 kHz, with exactly the shot\'s samples', () => {
  const p = pair();
  for (const bad of [wavOf(90, { channels: 1 }), wavOf(90, { rate: 44100 }), wavOf(90, { bits: 8 }), wavOf(90, { format: 3 }), wavOf(89), wavOf(90, { extra: 4 }), Buffer.from('not a wav')]) {
    const broken = { ...p, wav: bad, receipt: { ...p.receipt, stems: { ...p.receipt.stems, sfxDry: { file: 'sfx_dry.wav', sha256: sha256(bad) } } } };
    broken.bytes = Buffer.from(canonicalJson(broken.receipt), 'utf8');
    assert.throws(() => check(broken), /sound/i);
  }
});

test('the receipt must name the hash of this WAV', () => {
  const p = rebuilt(pair(), (r) => { r.stems.sfxDry.sha256 = '0'.repeat(64); });
  assert.throws(() => check(p), /sound/i);
});

test('the receipt must be the canonical bytes (a reformatted copy is refused), valid UTF-8, JSON, and small', () => {
  const p = pair();
  assert.throws(() => check({ ...p, bytes: Buffer.from(JSON.stringify(p.receipt, null, 2)) }), /sound/i);
  assert.throws(() => check({ ...p, bytes: Buffer.from([0xff, 0xfe, 0x7b]) }), /sound/i);
  assert.throws(() => check({ ...p, bytes: Buffer.alloc(SOUND_LIMITS.receiptBytes + 1, 0x20) }), /sound/i);
});

test('wrong schema, rate, frame rate, length or a mix stem are refused', () => {
  const edits = [(r) => { r.schema = 'other/1'; }, (r) => { r.sampleRate = 44100; }, (r) => { r.fps = 25; }, (r) => { r.durationS = 4; }, (r) => { r.stems.mix = { file: 'mix.wav', sha256: '0'.repeat(64) }; }, (r) => { r.stems.sfxDry.file = 'other.wav'; }];
  for (const edit of edits) assert.throws(() => check(rebuilt(pair(), edit)), /sound/i);
});

test('the three events must be there once, in order, pinned, with the asked name, time and level', () => {
  const edits = [
    (r) => { r.events.pop(); },
    (r) => { r.events.push({ ...r.events[0], id: 'extra' }); },
    (r) => { r.events.reverse(); },
    (r) => { r.events[1].pin = false; },
    (r) => { r.events[1].name = 'click'; },
    (r) => { r.events[1].tS = 1.9; },
    (r) => { r.events[1].requestedDb = -3; },
    (r) => { r.events[2] = { id: 'latch', droppedBy: 'rate' }; },
  ];
  for (const edit of edits) assert.throws(() => check(rebuilt(pair(), edit)), /sound/i);
});

test('the seat sound must start on the contact frame and its attack must follow within one frame', () => {
  for (const edit of [(r) => { r.events[1].placedSamples = [86401, 91000]; }, (r) => { r.events[1].attackSample = 86400 + 1601; }, (r) => { r.events[1].attackSample = 86399; }]) {
    assert.throws(() => check(rebuilt(pair(), edit)), /contact|sound/i);
  }
});

test('levels outside what the mixer reads, a head cut, or a sample that is not in the approved pack are refused', () => {
  const edits = [
    (r) => { r.events[0].appliedDb = -41; },
    (r) => { r.events[0].appliedDb = 7; },
    (r) => { r.events[2].clipped = 'head'; },
    (r) => { r.events[1].source.sha256 = '1'.repeat(64); },
    (r) => { r.events[1].source.file = 'impact-sounds/other.ogg'; },
    (r) => { r.events[1].source = { kind: 'sample', file: '../../x.ogg', sha256: '2'.repeat(64) }; },
  ];
  for (const edit of edits) assert.throws(() => check(rebuilt(pair(), edit)), /sound/i);
});

test('a cut at the end of the shot (tail) is allowed', () => {
  const p = rebuilt(pair(), (r) => { r.events[2].clipped = 'tail'; r.events[2].clipOffset = 10; });
  assert.equal(check(p).state, 'ready');
});
