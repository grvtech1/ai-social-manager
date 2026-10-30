// Shared word-list builder: buildMovesWordList.
// Invariants:
//   - Prefers audio_narration transcript (real ASR times).
//   - Falls back to presenter_video transcript (camera recording times).
//   - Falls back to synthetic (0.5 s/word) when no transcript exists.
//   - Returns { scenes, transcript, synthetic } — synthetic=true signals andaaze wale times.
//   - audio_narration takes priority over presenter_video when both are present.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { buildMovesWordList } from '../src/moves/word-list.js';
import { newId, nowIso } from '../src/core/util.js';

const NARRATIONS = [
  'Pehla step hai yeh.',
  'Doosra step chalao.',
  'Teesra step complete karo.',
  'Chautha point dekho.',
  'Paanchvan conclusion.',
];

function makeFixture(name = 'word-list') {
  const db = freshDb(name);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Word list test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = NARRATIONS.map((narration, i) => ({
    ...source.scenes[0], id: `p${i + 1}`,
    role: ['hook', 'context', 'explanation', 'takeaway', 'cta'][i],
    narration, claimIds: [], delivery: undefined,
  }));
  addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } },
    { createdBy: 'test' },
  );
  return { db, item, scenes };
}

// Helper to build a minimal valid transcript meta_json for an asset.
function transcriptMeta(words) {
  return JSON.stringify({
    transcript: {
      source: 'whisper-test',
      method: 'asr',
      words: words.map((w, i) => ({ text: w.text, start: w.start, end: w.end })),
    },
  });
}

function insertAsset(db, contentId, kind, metaJson) {
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,meta_json,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ast'), kind, `/fake/${kind}.mp4`, `${kind}.mp4`, 'abc123', 'user_upload', 'owned', 1, 1, contentId, metaJson, nowIso(),
  );
}

// ── tests ──────────────────────────────────────────────────────────────────────

test('buildMovesWordList: uses presenter_video transcript when no audio_narration exists', () => {
  const { db, item, scenes } = makeFixture('wl-presenter');

  // Real word times from a camera recording
  const realWords = [
    { text: 'Pehla', start: 0.1, end: 0.5 },
    { text: 'step', start: 0.5, end: 0.9 },
    { text: 'hai', start: 0.9, end: 1.1 },
    { text: 'Doosra', start: 1.4, end: 1.8 },
    { text: 'step', start: 1.8, end: 2.1 },
  ];
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(realWords));

  const result = buildMovesWordList(db, item.id, scenes);

  assert.equal(result.synthetic, false, 'should not be synthetic when presenter_video transcript exists');
  assert.ok(result.transcript.length > 0, 'should have words in transcript');
  // Real: first word starts at 0.1 (not 0.0 as synthetic would give)
  assert.ok(
    result.transcript[0].start > 0,
    `first word start should be >0 (real time), got ${result.transcript[0].start}`,
  );
  // Synthetic spacing is 0.5 s; real words have smaller gaps
  const gap = result.transcript[1].start - result.transcript[0].start;
  assert.ok(gap < 0.5, `word gap should be <0.5 s for real transcript, got ${gap}`);
});

test('buildMovesWordList: falls back to synthetic with synthetic=true when no transcript', () => {
  const { db, item, scenes } = makeFixture('wl-synthetic');
  // no asset inserted

  const result = buildMovesWordList(db, item.id, scenes);

  assert.equal(result.synthetic, true, 'should be synthetic when no transcript available');
  assert.ok(result.transcript.length > 0, 'synthetic result must have words');
  // Synthetic: first word at 0.0
  assert.equal(result.transcript[0].start, 0, 'first synthetic word starts at 0');
  // Synthetic: second word at 0.5
  assert.equal(result.transcript[1].start, 0.5, 'second synthetic word starts at 0.5');
});

test('buildMovesWordList: audio_narration takes priority over presenter_video', () => {
  const { db, item, scenes } = makeFixture('wl-priority');

  // Narration (uploaded) has later times; presenter_video has earlier times
  const narrationWords = [
    { text: 'Pehla', start: 5.0, end: 5.5 },
    { text: 'step', start: 5.5, end: 6.0 },
  ];
  const presenterWords = [
    { text: 'Pehla', start: 0.1, end: 0.5 },
    { text: 'step', start: 0.5, end: 0.9 },
  ];

  insertAsset(db, item.id, 'audio_narration', transcriptMeta(narrationWords));
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(presenterWords));

  const result = buildMovesWordList(db, item.id, scenes);

  assert.equal(result.synthetic, false);
  // audio_narration starts at 5.0; presenter_video starts at 0.1
  assert.ok(
    result.transcript[0].start >= 5.0,
    `audio_narration must take priority: first word should start at ~5.0, got ${result.transcript[0].start}`,
  );
});

test('buildMovesWordList: transcript words have sequential idx', () => {
  const { db, item, scenes } = makeFixture('wl-idx');

  const words = [
    { text: 'Alpha', start: 0.0, end: 0.3 },
    { text: 'Beta', start: 0.4, end: 0.7 },
    { text: 'Gamma', start: 0.8, end: 1.1 },
  ];
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(words));

  const result = buildMovesWordList(db, item.id, scenes);

  result.transcript.forEach((w, i) => {
    assert.equal(w.idx, i, `word[${i}].idx must be ${i}, got ${w.idx}`);
  });
});

// ── render's moveWords priority (Issue 1b) ─────────────────────────────────────

test('buildMovesWordList: render moveWords take highest priority over asset transcript', () => {
  const { db, item, scenes } = makeFixture('wl-render-priority');

  // Insert a presenter_video transcript with early times
  const assetWords = [{ text: 'Asset', start: 5.0, end: 5.4 }, { text: 'word', start: 5.4, end: 5.8 }];
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(assetWords));

  // Add a succeeded render for this version with moveWords at different (post-edit) times
  const renderMoveWords = [
    { text: 'Pehla', start: 0.2, end: 0.55, idx: 0 },
    { text: 'step', start: 0.6, end: 0.95, idx: 1 },
    { text: 'hai', start: 1.0, end: 1.2, idx: 2 },
  ];
  const versionRow = db.get("SELECT id FROM content_versions WHERE content_id = ? ORDER BY created_at DESC LIMIT 1", item.id);
  db.run(
    `INSERT INTO renders (id,content_id,version_id,status,fingerprint,timings_json,tts_provider,created_at,finished_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('rnd'), item.id, versionRow.id, 'succeeded', 'fp1',
    JSON.stringify({ moveWords: renderMoveWords }), 'upload', nowIso(), nowIso(),
  );

  const result = buildMovesWordList(db, item.id, scenes, { versionId: versionRow.id });

  assert.equal(result.synthetic, false, 'render moveWords → not synthetic');
  // Must use render's moveWords, not asset transcript (start 5.0)
  assert.ok(
    result.transcript[0].start < 1.0,
    `render moveWords must take priority: first word start should be ~0.2 (render), not 5.0 (asset). Got ${result.transcript[0].start}`,
  );
  // Text must match render's words, not asset's
  assert.equal(result.transcript[0].text, 'Pehla',
    `first word text must be "Pehla" (render), not "Asset". Got "${result.transcript[0].text}"`);
});

test('buildMovesWordList: falls back to asset transcript when no render exists', () => {
  const { db, item, scenes } = makeFixture('wl-fallback-no-render');

  const assetWords = [{ text: 'Asset', start: 5.0, end: 5.4 }, { text: 'word', start: 5.4, end: 5.8 }];
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(assetWords));

  const versionRow = db.get("SELECT id FROM content_versions WHERE content_id = ? ORDER BY created_at DESC LIMIT 1", item.id);
  const result = buildMovesWordList(db, item.id, scenes, { versionId: versionRow.id });

  assert.equal(result.synthetic, false);
  // No render → uses asset transcript → start ~5.0
  assert.ok(result.transcript[0].start >= 5.0,
    `should use asset transcript when no render: first word start should be ~5.0, got ${result.transcript[0].start}`);
});

test('buildMovesWordList: render without moveWords falls back to asset transcript', () => {
  const { db, item, scenes } = makeFixture('wl-render-no-movewords');

  const assetWords = [{ text: 'Asset', start: 5.0, end: 5.4 }, { text: 'word', start: 5.4, end: 5.8 }];
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(assetWords));

  const versionRow = db.get("SELECT id FROM content_versions WHERE content_id = ? ORDER BY created_at DESC LIMIT 1", item.id);
  // Render exists but has no moveWords in timings_json
  db.run(
    `INSERT INTO renders (id,content_id,version_id,status,fingerprint,timings_json,tts_provider,created_at,finished_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('rnd'), item.id, versionRow.id, 'succeeded', 'fp2',
    JSON.stringify({ scenes: [] }), 'upload', nowIso(), nowIso(),
  );

  const result = buildMovesWordList(db, item.id, scenes, { versionId: versionRow.id });

  assert.equal(result.synthetic, false);
  assert.ok(result.transcript[0].start >= 5.0,
    `render without moveWords must fall back to asset: got ${result.transcript[0].start}`);
});

test('buildMovesWordList: synthetic=true when no render AND no transcript (first render path)', () => {
  const { db, item, scenes } = makeFixture('wl-first-render');
  // No asset, no render
  const versionRow = db.get("SELECT id FROM content_versions WHERE content_id = ? ORDER BY created_at DESC LIMIT 1", item.id);
  const result = buildMovesWordList(db, item.id, scenes, { versionId: versionRow.id });
  assert.equal(result.synthetic, true, 'no render, no transcript → synthetic');
});

test('buildMovesWordList: scenes have correct words with real times', () => {
  const { db, item, scenes } = makeFixture('wl-scenes');

  const realWords = [
    { text: 'Pehla', start: 0.1, end: 0.5 },
    { text: 'step', start: 0.5, end: 0.9 },
    { text: 'hai', start: 0.9, end: 1.1 },
    { text: 'yeh', start: 1.1, end: 1.3 },
    { text: 'Doosra', start: 1.5, end: 1.9 },
    { text: 'step', start: 1.9, end: 2.2 },
    { text: 'chalao', start: 2.2, end: 2.6 },
  ];
  insertAsset(db, item.id, 'presenter_video', transcriptMeta(realWords));

  const result = buildMovesWordList(db, item.id, scenes);

  assert.ok(Array.isArray(result.scenes), 'scenes must be an array');
  assert.equal(result.scenes.length, scenes.length, 'must have same number of scenes');
  // All scenes must have a words array
  result.scenes.forEach((s, i) => {
    assert.ok(Array.isArray(s.words), `scene[${i}] must have words array`);
    assert.ok(typeof s.text === 'string', `scene[${i}] must have text string`);
  });
});
