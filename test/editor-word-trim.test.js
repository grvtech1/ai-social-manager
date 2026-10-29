// M2 Slice 2: word-boundary trim command — unit + integration tests.
// Tests cover: correct exclude range, undo/redo, aligned-times flag, 0-render guarantee,
// fingerprint identity when unused, and rejection of invalid inputs.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-word-trim.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft } from '../src/content/edit-drafts.js';
import { nowIso, canonicalJson } from '../src/core/util.js';
import { updateSettings } from '../src/core/settings.js';

// Seven-word transcript for the non-zero-offset fixture.
// Scene 0 occupies the take at [0, 2.0]; scene 1 occupies [2.0, 4.0].
// Words 0-2 are BEFORE scene 1's window — using any of them for a trim on scene 1 is a clock bug.
const OFFSET_WORDS = [
  { text: 'zero',   start: 0.0, end: 0.5 },  // index 0 — before scene 1's window
  { text: 'one',    start: 0.6, end: 1.0 },  // index 1 — before scene 1's window
  { text: 'two',    start: 1.1, end: 1.8 },  // index 2 — before scene 1's window
  { text: 'three',  start: 2.0, end: 2.5 },  // index 3 — scene 1 starts here
  { text: 'four',   start: 2.6, end: 3.0 },  // index 4 — in scene 1
  { text: 'five',   start: 3.1, end: 3.5 },  // index 5 — in scene 1
  { text: 'six',    start: 3.6, end: 4.0 },  // index 6 — scene 1 ends here
];

// Six-word transcript with predictable times. Word 4 = 'great' at [2.0, 2.5].
const WORDS = [
  { text: 'Hello', start: 0.0, end: 0.5 },
  { text: 'World', start: 0.6, end: 1.0 },
  { text: 'this',  start: 1.1, end: 1.5 },
  { text: 'is',    start: 1.6, end: 1.9 },
  { text: 'great', start: 2.0, end: 2.5 },
  { text: 'stuff', start: 2.6, end: 3.0 },
];

// Aligned times for the same words. Word 4 aligned at [3.0, 3.5] — different from raw.
const ALIGNED_PARALLEL = WORDS.map((_, i) => (i === 4 ? { s: 3.0, e: 3.5 } : null));

function fixture({ alignedWords = null } = {}) {
  const db = freshDb('word-trim');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Trim test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0],
    id: `p${i + 1}`,
    role,
    narration: `Point ${i + 1} begins here. The second line is complete.`,
    claimIds: [],
    beats: [],
    delivery: undefined,
  }));
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };

  const meta = {
    takeLook: { seconds: 5 },
    transcript: { source: 'test', method: 'asr', clock: 'file', words: WORDS },
    ...(alignedWords ? { transcriptAligned: alignedWords } : {}),
  };
  db.run(
    'INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
    'ast_take', 'take_video', 'take.mp4', 'take.mp4', 'abc123hash', 'user_upload', 'owned', item.id, nowIso(), JSON.stringify(meta)
  );

  const takePlan = {
    engine: 'lines',
    madeAt: nowIso(),
    by: 'fixture',
    points: scenes.map(s => ({
      sceneId: s.id, takeId: 'ast_take', start: 0, end: 5,
      score: 1, why: 'fixture', added: [], drop: [], alternatives: [],
    })),
    lines: scenes.flatMap(s => [1, 2].map(i => ({
      id: `${s.id}:${i}`,
      sceneId: s.id,
      text: i === 1
        ? `Point ${Number(s.id.slice(1))} begins here.`
        : 'The second line is complete.',
      status: 'kept',
      takeId: 'ast_take',
      start: (i - 1) * 0.5,
      end: i * 0.5,
      coverage: 1,
      why: 'fixture',
    }))),
    pieces: [],
  };
  pkg.takePlan = takePlan;
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, version };
}

// ── RED tests (all fail until trim.atWord is implemented) ─────────────────────

test('trim.atWord side:end produces exclude from word boundary to scene end', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
  });
  assert.deepEqual(d.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_take', ranges: [{ from: 2.5, to: 5 }] },
  ]);
});

test('trim.atWord side:start produces exclude from scene start to word boundary (confirmDropLine required because range covers line p2:1)', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  // Range [0, 0.6] fully covers line p2:1 [0, 0.5] → confirmDropLine: true is required.
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 1, side: 'start', confirmDropLine: true,
  });
  assert.deepEqual(d.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_take', ranges: [{ from: 0, to: 0.6 }] },
  ]);
});

test('trim.atWord undo removes the exclude range; redo restores the exact same range', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
  });
  assert.ok(Array.isArray(d.project.package.takePlan.takeExcludes), 'exclude present after trim');

  d = undoEditorDraft(db, item.id, d.rev);
  assert.equal(
    d.project.package.takePlan.takeExcludes, undefined,
    'takeExcludes absent after undo'
  );

  d = redoEditorDraft(db, item.id, d.rev);
  assert.deepEqual(
    d.project.package.takePlan.takeExcludes,
    [{ takeId: 'ast_take', ranges: [{ from: 2.5, to: 5 }] }],
    'redo restores the same exclude range'
  );
});

test('trim.atWord with alignedTimes ON uses aligned word times, not raw Whisper times', () => {
  const { db, item } = fixture({ alignedWords: ALIGNED_PARALLEL });
  updateSettings(db, { production: { captions: { alignedTimes: true } } }, 'test');
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
  });
  // Aligned word 4 ends at 3.5 (not raw 2.5).
  assert.deepEqual(d.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_take', ranges: [{ from: 3.5, to: 5 }] },
  ]);
});

test('trim.atWord with alignedTimes OFF uses raw times even when alignedParallel exists', () => {
  const { db, item } = fixture({ alignedWords: ALIGNED_PARALLEL });
  // alignedTimes defaults to false — no updateSettings call
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
  });
  // Raw word 4 ends at 2.5
  assert.deepEqual(d.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_take', ranges: [{ from: 2.5, to: 5 }] },
  ]);
});

test('0 renders queued during trim gesture (draft-only, no jobs until Apply)', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
  });
  const jobCount = db.get('SELECT COUNT(*) AS n FROM jobs').n;
  assert.equal(jobCount, 0);
});

test('package JSON is byte-identical when no trim.atWord command has been applied', () => {
  const { db, item, version } = fixture();
  const d = getEditorDraft(db, item.id);
  // A fresh draft must match the saved version exactly.
  assert.equal(
    canonicalJson(d.project.package),
    canonicalJson(version.package),
    'draft package matches version before any edit'
  );
  assert.equal(
    d.project.package.takePlan?.takeExcludes,
    undefined,
    'no takeExcludes in untouched draft'
  );
});

test('trim.atWord rejects out-of-range wordIndex', () => {
  const { db, item } = fixture();
  const d = getEditorDraft(db, item.id);
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, {
      type: 'trim.atWord', sceneIndex: 1, wordIndex: 999, side: 'end',
    }),
    /word/i
  );
});

test('trim.atWord rejects a non-lines-engine project', () => {
  const { db, item, version } = fixture();
  // Swap takePlan to points engine.
  const pkg = structuredClone(version.package);
  pkg.takePlan.engine = 'points';
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  const d = getEditorDraft(db, item.id);
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, {
      type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
    }),
    /line by line/i
  );
});

test('pure applyEditorCommand with explicit context produces correct exclude range', () => {
  const { version } = fixture();
  const project = createEditProject(version.package);
  const result = applyEditorCommand(
    project,
    { type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end' },
    { trimTakeId: 'ast_take', trimWords: WORDS, trimPointStart: 0, trimPointEnd: 5 }
  );
  assert.deepEqual(result.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_take', ranges: [{ from: 2.5, to: 5 }] },
  ]);
});

test('pure applyEditorCommand throws when context is missing (no trimTakeId)', () => {
  const { version } = fixture();
  const project = createEditProject(version.package);
  assert.throws(
    () => applyEditorCommand(project, { type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end' }, {}),
    /take words/i
  );
});

// ── Issue 1: clock safety ─────────────────────────────────────────────────────
// The take transcript is one continuous clock (e.g. 0–30 s).
// Each scene uses a WINDOW [pt.start, pt.end] inside that clock.
// wordIndex refers to the GLOBAL words array.
// Before the fix: a word at t=0.3 could be used to trim scene 1 whose window starts
// at t=2.0, producing an exclude range [0.3, 4.0] that starts BEFORE the scene.

function offsetFixture() {
  // Uses OFFSET_WORDS: words 0-2 are in the take before scene 1 ([0, 2.0] window),
  // words 3-6 are inside scene 1 ([2.0, 4.0] window).
  const db = freshDb('word-trim-offset');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Offset test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  // Package schema requires >=3 scenes.
  const scenes = ['hook', 'context', 'explanation'].map((role, i) => ({
    ...source.scenes[0],
    id: `op${i + 1}`,
    role,
    narration: `Offset scene ${i + 1} text here. And the second line.`,
    claimIds: [],
    beats: [],
    delivery: undefined,
  }));
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };

  const meta = {
    takeLook: { seconds: 4 },
    transcript: { source: 'test', method: 'asr', clock: 'file', words: OFFSET_WORDS },
  };
  db.run(
    'INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
    'ast_offset', 'take_video', 'take.mp4', 'take.mp4', 'def456hash', 'user_upload', 'owned', item.id, nowIso(), JSON.stringify(meta)
  );

  const takePlan = {
    engine: 'lines',
    madeAt: nowIso(),
    by: 'fixture',
    // Scene 0 (op1): window [0, 2.0] in transcript clock.
    // Scene 1 (op2): window [2.0, 4.0] in transcript clock.
    // Scene 2 (op3): window [4.0, 5.0] — reuses the same take for schema validity.
    points: [
      { sceneId: 'op1', takeId: 'ast_offset', start: 0, end: 2.0, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] },
      { sceneId: 'op2', takeId: 'ast_offset', start: 2.0, end: 4.0, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] },
      { sceneId: 'op3', takeId: 'ast_offset', start: 4.0, end: 5.0, score: 1, why: 'fixture', added: [], drop: [], alternatives: [] },
    ],
    lines: [
      // op1 lines inside [0, 2.0]
      { id: 'op1:1', sceneId: 'op1', text: 'Offset scene 1 text here.', status: 'kept', takeId: 'ast_offset', start: 0.0, end: 1.0, coverage: 1, why: 'fixture' },
      { id: 'op1:2', sceneId: 'op1', text: 'And the second line.', status: 'kept', takeId: 'ast_offset', start: 1.0, end: 2.0, coverage: 1, why: 'fixture' },
      // op2 lines inside [2.0, 4.0]
      { id: 'op2:1', sceneId: 'op2', text: 'Offset scene 2 text here.', status: 'kept', takeId: 'ast_offset', start: 2.0, end: 2.7, coverage: 1, why: 'fixture' },
      { id: 'op2:2', sceneId: 'op2', text: 'And the second line.', status: 'kept', takeId: 'ast_offset', start: 2.8, end: 3.6, coverage: 1, why: 'fixture' },
      // op3 lines inside [4.0, 5.0]
      { id: 'op3:1', sceneId: 'op3', text: 'Offset scene 3 text here.', status: 'kept', takeId: 'ast_offset', start: 4.0, end: 4.5, coverage: 1, why: 'fixture' },
      { id: 'op3:2', sceneId: 'op3', text: 'And the second line.', status: 'kept', takeId: 'ast_offset', start: 4.5, end: 5.0, coverage: 1, why: 'fixture' },
    ],
    pieces: [],
  };
  pkg.takePlan = takePlan;
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, version };
}

// RED: before fix, word[0] is outside scene 1's [2.0, 4.0] window yet no error is thrown.
// After fix, this must throw because the word is not within [pt.start, pt.end].
test('trim.atWord clock safety: rejects word that is before the scene window (fails before fix)', () => {
  const { db, item } = offsetFixture();
  const d = getEditorDraft(db, item.id);
  // word[0] is at [0.0, 0.5] — BEFORE scene 1's window [2.0, 4.0].
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, {
      type: 'trim.atWord', sceneIndex: 1, wordIndex: 0, side: 'end',
    }),
    /scene.*window|window.*scene|word.*scene|outside/i,
    'should reject: word is not within the scene window'
  );
});

// GREEN (after fix): a word truly inside the scene window produces the correct range.
test('trim.atWord clock safety: uses correct transcript clock for scene at non-zero offset', () => {
  const { db, item } = offsetFixture();
  let d = getEditorDraft(db, item.id);
  // word[4] = { text: 'four', start: 2.6, end: 3.0 } — within scene 1's [2.0, 4.0].
  // side='end': from=word.end=3.0, to=pt.end=4.0 → exclude [3.0, 4.0].
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'end',
  });
  assert.deepEqual(d.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_offset', ranges: [{ from: 3.0, to: 4.0 }] },
  ]);
});

// ── Issue 2: line safety ──────────────────────────────────────────────────────
// If the exclude range would remove ALL words of a story line, the command must
// refuse with a clear Hinglish message unless confirmDropLine: true is passed.

// RED: before fix, this silently drops line p2:2 instead of throwing.
// word[0] side='end': from=word[0].end=0.5, to=pt.end=5 → drops line p2:2 [0.5, 1.0].
test('trim.atWord line safety: refuses when trim would silently drop a story line (fails before fix)', () => {
  const { db, item } = fixture();
  const d = getEditorDraft(db, item.id);
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, {
      type: 'trim.atWord', sceneIndex: 1, wordIndex: 0, side: 'end',
    }),
    /line|kaato|story/i,
    'should refuse to silently drop a story line'
  );
});

// GREEN (after fix): with confirmDropLine: true the trim is applied.
test('trim.atWord line safety: succeeds with confirmDropLine:true when a line would be dropped', () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  // word[0] end=0.5, side='end': range [0.5, 5] drops line p2:2 [0.5, 1.0].
  // confirmDropLine: true authorises the drop.
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'trim.atWord', sceneIndex: 1, wordIndex: 0, side: 'end', confirmDropLine: true,
  });
  assert.deepEqual(d.project.package.takePlan.takeExcludes, [
    { takeId: 'ast_take', ranges: [{ from: 0.5, to: 5 }] },
  ]);
});
