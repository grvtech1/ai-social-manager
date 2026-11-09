// QC single tick: the ONE table of which failing checks he may accept with his tick (taste) and which must be fixed
// (hard). Every check id the QC code can write is classified; one that is not is hard. No server, no DB, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_CLASSES, checkClass, classOf, isTaste } from '../src/qc/check-classes.js';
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

test('every row is taste or hard with a plain-English reason (no Hinglish, no empty why); a finding row decides per finding', () => {
  for (const [id, c] of Object.entries(CHECK_CLASSES)) {
    assert.ok(['taste', 'hard', 'finding', 'owner_review'].includes(c.kind), `${id}: kind`);
    assert.ok(Object.isFrozen(c), `${id}: frozen`);
    const shown = c.kind === 'finding' ? checkClass(id) : c;
    assert.ok(['taste', 'hard', 'owner_review'].includes(shown.kind), `${id}: resolved kind`);
    assert.ok(typeof shown.why === 'string' && shown.why.length >= 10 && shown.why.length <= 160, `${id}: why`);
  }
  assert.ok(Object.isFrozen(CHECK_CLASSES));
});

test('OVERRIDABLE is read from the table: its taste rows and the rows that are taste for one kind of finding', () => {
  const may = Object.entries(CHECK_CLASSES).filter(([, c]) => c.kind === 'taste' || c.kind === 'finding').map(([id]) => id).sort();
  assert.deepEqual([...OVERRIDABLE].sort(), may);
});

// Owner's answer (9 Nov): sources.fresh is taste ONLY for the "older than N days" finding (his own limit in Setup); a missing,
// unverifiable, changed, removed or disputed source stays hard; a finding of any other shape is hard.
// Final review L1: the age finding is taste ONLY when the same report proves every source was re-checked in the window (the
// "not re-checked" warning is hidden behind the age fail, so ticking it must not hide it); an older report without that proof is hard.
test('sources.fresh: the age finding with every source re-checked is taste; every other finding, and an unknown shape, is hard', () => {
  const fresh = (detail, label = 'Time-sensitive sources still hold') => ({ id: 'sources.fresh', status: 'fail', label, detail });
  const OK = ' Every source was re-checked in the last 24h.';
  assert.equal(classOf(fresh(`Source(s) s1 are older than 7 days.${OK}`)).kind, 'taste');
  assert.equal(classOf(fresh(`Source(s) s1, s3 are older than 35 days.${OK}`)).kind, 'taste');
  assert.match(classOf(fresh(`Source(s) s1 are older than 7 days.${OK}`)).why, /your own/i);
  for (const detail of [
    'Source(s) s1 are older than 7 days.',
    'Source(s) s1 are older than 7 days. Not re-checked in the last 24h: s1.',
    `Source(s) s1 are older than 7 days.${OK} Also s2 (changed) changed or were removed.`,
    'Missing evidence: s2.',
    'Some sources are uncaptured or their latest check failed. Freshness has not been verified.',
    'Source(s) s1 (changed) changed or were removed.',
    'Source(s) s2 (disputed), s3 (retracted) changed or were removed.',
    'Source(s) s1 are older than 7 days. Also s2 (changed) changed or were removed.',
    'Source(s) s1 are older than many days.',
    'source(s) s1 are older than 7 days.',
    '',
  ]) assert.equal(classOf(fresh(detail)).kind, 'hard', detail || '(empty)');
  assert.equal(classOf({ id: 'sources.fresh', status: 'fail' }).kind, 'hard', 'no finding');
  assert.equal(checkClass('sources.fresh').kind, 'hard', 'by id alone (no finding to read) it is hard');
  assert.equal(isTaste('sources.fresh'), false);
});

test('human.only stays hard and says in plain words what to change: record yourself, or switch the rule off yourself in Settings', () => {
  const why = checkClass('human.only').why;
  assert.equal(checkClass('human.only').kind, 'hard');
  assert.match(why, /record/i);
  assert.match(why, /Settings/);
  assert.match(why, /only you/i);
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
    'privacy.text', 'privacy.screen_scan', 'presenter.review', 'content.links', // privacy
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
  // Coordinator's ruling (9 Nov): these three stay taste. They measure his own look and sound choices; the muting-protected
  // list is about LEARNED rules (no rule may mute them), not about him deciding on his own video.
  const allowed = new Set(['audio.clipping', 'critic.loudness', 'critic.broll']);
  for (const id of allowed) assert.equal(isTaste(id), true, `${id} stays taste (ruling)`);
  const taste = [...PROTECTED_CHECKS].filter((id) => isTaste(id) && !allowed.has(id));
  assert.deepEqual(taste, [], 'protected from muting means it stays in front of him: hard');
  for (const id of ['instagram.safe', 'facebook.version', 'creator.voice', 'cta.spoken', 'narration.matches_script', 'captions.match', 'video.stream_durations', 'content.original_value', 'critic.story']) {
    assert.equal(checkClass(id).kind, 'hard', id);
  }
});
