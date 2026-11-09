// QC single tick: the ONE table of which failing checks he may accept with his tick (taste) and which must be fixed
// (hard). Every check id the QC code can write is classified; one that is not is hard. No server, no DB, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_CLASSES, checkClass, isTaste } from '../src/qc/check-classes.js';
import { OVERRIDABLE } from '../src/qc/override.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Where QC checks are written: every file of src/qc and src/critic, and the fact checks QC runs.
const SOURCES = [
  ...fs.readdirSync(path.join(root, 'src/qc')).map((f) => `src/qc/${f}`),
  ...fs.readdirSync(path.join(root, 'src/critic')).map((f) => `src/critic/${f}`),
  'src/scripting/fact-proof.js',
  'src/scripting/fact-script.js',
].filter((f) => f.endsWith('.js'));
// Dotted words in those files that are not check ids (a job type, file names, a cut-frames buffer key).
const NOT_A_CHECK = new Set(['content.qc', 'critic.json', 'eyes_check.py', 'frames.gray', 'y.raw']);

function idsInSources() {
  const found = new Set();
  for (const rel of SOURCES) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/['`]([a-z][a-z_]*\.[a-z][a-z_]*)['`]/g)) if (!NOT_A_CHECK.has(m[1])) found.add(m[1]);
  }
  return found;
}

test('every check id written in src/qc, src/critic and the fact checks is in the one table', () => {
  const missing = [...idsInSources()].filter((id) => !Object.hasOwn(CHECK_CLASSES, id)).sort();
  assert.deepEqual(missing, [], `classify these in src/qc/check-classes.js (taste or hard): ${missing.join(', ')}`);
});

test('the table has no stale rows: every classified id is still written somewhere', () => {
  const written = idsInSources();
  const stale = Object.keys(CHECK_CLASSES).filter((id) => !written.has(id)).sort();
  assert.deepEqual(stale, [], `no QC code writes these any more: ${stale.join(', ')}`);
});

test('a new, unclassified check is hard: never accepted with the tick, never overridable', () => {
  for (const id of ['brand.new_check', 'audio.something_new', '', '__proto__', 'constructor', 'toString']) {
    assert.equal(checkClass(id).kind, 'hard', `${id || '(empty)'} defaults to hard`);
    assert.equal(isTaste(id), false);
    assert.equal(OVERRIDABLE.has(id), false);
  }
  assert.match(checkClass('brand.new_check').why, /not classified/);
});

test('every row is taste or hard with a plain-English reason (no Hinglish, no empty why)', () => {
  for (const [id, c] of Object.entries(CHECK_CLASSES)) {
    assert.ok(['taste', 'hard'].includes(c.kind), `${id}: kind`);
    assert.ok(typeof c.why === 'string' && c.why.length >= 10 && c.why.length <= 160, `${id}: why`);
    assert.ok(Object.isFrozen(c), `${id}: frozen`);
  }
  assert.ok(Object.isFrozen(CHECK_CLASSES));
});

test('OVERRIDABLE is read from the table: exactly its taste rows', () => {
  const taste = Object.entries(CHECK_CLASSES).filter(([, c]) => c.kind === 'taste').map(([id]) => id).sort();
  assert.deepEqual([...OVERRIDABLE].sort(), taste);
});

test('the checks he could already override stay taste (but critic.story); the platform, privacy, rights, honesty and file rules stay hard', () => {
  for (const id of ['hook.matches', 'content.takeaway', 'content.cta', 'series.length', 'captions.fit', 'slides.fit', 'audio.clipping', 'critic.loudness', 'critic.broll']) {
    assert.equal(checkClass(id).kind, 'taste', id);
  }
  // Security review L1: a missing script line may carry a claim, a hedge, an attribution or a disclosure, and the finding does
  // not say which scene it came from, so it is hard.
  assert.equal(checkClass('critic.story').kind, 'hard');
  const hardIds = [
    'video.present', 'video.format', 'video.faststart', 'video.size', 'video.duration', 'audio.intelligible', // the platform refuses / broken file
    'privacy.media', 'privacy.text', 'privacy.screen_scan', 'presenter.review', 'content.links', // privacy
    'assets.rights', 'assets.voice', 'disclosure.stock', // rights
    'disclosure.ai', 'disclosure.voice_match', 'human.only', // AI labels and his Human-only rule
    'claims.sourced', 'claims.rumor', 'sources.fresh', 'sources.verified', 'facts.pack', 'motion.quotes', 'content.no_fake_experience', 'demo.present', 'language.hype', // honesty
    'package.valid', 'content.placeholders', 'metadata.limits', 'qc.unexplained_fail',
  ];
  for (const id of hardIds) assert.equal(checkClass(id).kind, 'hard', id);
});

// Security review M2: taste is ONLY a look or craft check with a real fail path today. These ten, exactly.
const TASTE = ['audio.clipping', 'captions.fit', 'captions.face_clearance', 'slides.fit', 'critic.loudness', 'critic.broll', 'hook.matches', 'content.takeaway', 'content.cta', 'series.length'];

test('the taste rows are exactly the ten look and craft checks that can fail today (captions.face_clearance is the one new id)', () => {
  const taste = Object.keys(CHECK_CLASSES).filter(isTaste).sort();
  assert.deepEqual(taste, [...TASTE].sort());
});

test('every taste row has a real fail path in the QC code (a "fail" status written with that id)', () => {
  const lines = SOURCES.flatMap((rel) => fs.readFileSync(path.join(root, rel), 'utf8').split('\n'));
  for (const id of TASTE) {
    const at = lines.flatMap((l, i) => (l.includes(`'${id}'`) ? [i] : []));
    const fails = at.some((i) => lines.slice(i, i + 4).join(' ').includes("'fail'"));
    assert.ok(fails, `${id}: no 'fail' status is written with it, so it must be hard`);
  }
});

test('no check protected from muting is taste, except the three that could already be overridden and can fail (audio.clipping, critic.loudness, critic.broll)', async () => {
  const { PROTECTED_CHECKS } = await import('../src/learning/registry.js');
  const allowed = new Set(['audio.clipping', 'critic.loudness', 'critic.broll']);
  const taste = [...PROTECTED_CHECKS].filter((id) => isTaste(id) && !allowed.has(id));
  assert.deepEqual(taste, [], 'protected from muting means it stays in front of him: hard');
  for (const id of ['instagram.safe', 'facebook.version', 'creator.voice', 'cta.spoken', 'narration.matches_script', 'captions.match', 'video.stream_durations', 'content.original_value', 'critic.story']) {
    assert.equal(checkClass(id).kind, 'hard', id);
  }
});
