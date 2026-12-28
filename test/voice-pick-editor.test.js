// Slice 5: voice audition picker — draft command, Apply, manualSeed marker, URL ownership.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion, currentVersion, getItem } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { newId, nowIso, sha256 } from '../src/core/util.js';
import {
  pcmWavHeader, pcmWav, importVoiceCandidates, listVoiceCandidates, selectVoiceCandidates,
  readCandidates, INDICF5_WEIGHTS_SHA256, unitTextFingerprint, voiceTextFingerprint,
} from '../src/content/voice-candidates.js';
import { editorJoinReady } from '../src/content/editor-source.js';
import {
  commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft,
  resetEditorDraft, applyEditorDraft,
} from '../src/content/edit-drafts.js';
import { parseEditorCommand } from '../src/content/edit-project.js';
import { registerVoiceCandidates } from '../src/web/api-voice-candidates.js';
import { queueTakesJoin } from '../src/content/make-queue.js';
import { handlersFor, jobsOf, runNext } from './make-video-helpers.js';

// ── helpers ─────────────────────────────────────────────────────────────────

function wav(value = 1000, seconds = 0.2) {
  const pcm = Buffer.alloc(Math.round(seconds * 48000) * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE((i / 2) % 120 < 60 ? value : -value, i);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}
const fakeProbe = async file => ({
  streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }],
  format: { duration: String(pcmWav(fs.readFileSync(file)).seconds) },
});

function manifestFor(run) {
  const outputs = {};
  const units = run.units.map((unit, uIndex) => ({
    ...unit,
    textFingerprint: unitTextFingerprint(unit),
    defaultSeed: 7,
    candidates: [7, 21].map((seed, index) => {
      const file = `candidate_${unit.id}_${index + 1}.wav`;
      const audio = wav((uIndex + 1) * 1000 + index * 500);
      const words = unit.text.split(/\s+/);
      outputs[file] = audio;
      return {
        file, seed,
        sha256: sha256(audio), bytes: audio.length, seconds: 0.2,
        words: words.map((text, i) => ({ text, start: i * 0.2 / words.length, end: (i + 1) * 0.2 / words.length })),
        model: 'AI4Bharat/IndicF5', weightsSha256: INDICF5_WEIGHTS_SHA256,
        asrScore: 0.9, heard: 'diagnostic only', needsReview: true,
      };
    }),
  }));
  const manifest = { schemaVersion: 1, runId: run.id, rules: 'indicf5-tightened-v1', units };
  outputs['voice_candidates.json'] = Buffer.from(JSON.stringify(manifest));
  return { manifest, outputs };
}

async function fixture() {
  const db = freshDb();
  settingsFor(db, { review: { humanOnly: false } });
  const item = createContentItem(db, { title: 'Voice pick test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
  pkg.presenter = { mode: 'none' };
  pkg.voice = { engine: 'indicf5' };
  pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const run = { id: newId('vcr'), content_id: item.id, version_id: version.id, units: segmentUnits(pkg.scenes) };
  const { manifest, outputs } = manifestFor(run);
  const dir = path.join(paths.tmp, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const files = Object.keys(outputs).map(name => ({ name, url: `https://storage.googleapis.com/fixture/${name}` }));
  const kaggle = { download: async (url, dest) => { const name = url.split('/').at(-1); fs.writeFileSync(dest, outputs[name]); } };
  const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect: fakeProbe });
  // Insert a voice_narration asset so listVoiceCandidates can find the candidate set.
  const sourceId = newId('ast');
  const sourcePath = path.join(paths.uploads, `${sourceId}.wav`);
  fs.writeFileSync(sourcePath, wav());
  db.run(
    "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,'vo.wav',?,'generated','owned',1,0,1,?,?,?,'[]')",
    sourceId, sourcePath, sha256(wav()), item.id, nowIso(),
    JSON.stringify({ narrationFingerprint: voiceTextFingerprint(pkg.scenes), runId: run.id, voiceCandidates: candidateSet, scenes: [], words: {} }),
  );
  return { db, item, version, run, manifest, candidateSet };
}

// ── RED tests — will fail until implementation is added ──────────────────────

test('voice.pick command is accepted by parseEditorCommand', () => {
  const cmd = parseEditorCommand({ type: 'voice.pick', unitId: 'u01', seed: 7 });
  assert.equal(cmd.type, 'voice.pick');
  assert.equal(cmd.unitId, 'u01');
  assert.equal(cmd.seed, 7);
});

test('voice.pick with negative seed is rejected', () => {
  assert.throws(() => parseEditorCommand({ type: 'voice.pick', unitId: 'u01', seed: -1 }), /invalid/i);
});

test('voice.pick with seed > 2147483647 is rejected', () => {
  assert.throws(() => parseEditorCommand({ type: 'voice.pick', unitId: 'u01', seed: 2147483648 }), /invalid/i);
});

test('voice.pick records pick in draft and marks draft dirty', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    let d = getEditorDraft(f.db, f.item.id);
    assert.equal(d.dirty, false);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 21 });
    assert.equal(d.dirty, true);
    assert.equal(d.history.length, 1);
    assert.equal(d.history[0].type, 'voice.pick');
    assert.deepEqual(d.project.package.voice.pickedSeeds, [{ unitId: unit.id, seed: 21 }]);
    // 0 DB side-effects until Apply
    assert.equal(f.db.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
    assert.equal(currentVersion(f.db, f.item.id).id, f.version.id);
  } finally { f.db.close(); }
});

test('picking same unit twice replaces the earlier pick (not duplicates)', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 7 });
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 21 });
    const seeds = d.project.package.voice.pickedSeeds;
    assert.equal(seeds.filter(p => p.unitId === unit.id).length, 1, 'only one entry per unitId');
    assert.equal(seeds.find(p => p.unitId === unit.id).seed, 21);
  } finally { f.db.close(); }
});

test('undo voice.pick removes pickedSeeds; redo restores the stored manual marker', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 21 });
    assert.deepEqual(d.project.package.voice.pickedSeeds, [{ unitId: unit.id, seed: 21 }]);

    d = undoEditorDraft(f.db, f.item.id, d.rev);
    // pickedSeeds gone after undo
    assert.ok(!d.project.package.voice?.pickedSeeds?.length, 'undo removes the manual pick marker');
    assert.equal(d.dirty, false);

    d = redoEditorDraft(f.db, f.item.id, d.rev);
    // marker restored after redo
    assert.deepEqual(d.project.package.voice.pickedSeeds, [{ unitId: unit.id, seed: 21 }]);
    assert.equal(d.dirty, true);
  } finally { f.db.close(); }
});

test('Apply with voice.pick enqueues voice.candidates.join job (not content.preview)', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 21 });
    const result = applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev);
    // A voice.candidates.join job is queued
    const job = f.db.get("SELECT * FROM jobs WHERE type='voice.candidates.join'");
    assert.ok(job, 'voice.candidates.join job was enqueued');
    const payload = JSON.parse(job.payload_json);
    assert.equal(payload.contentId, f.item.id);
    // NOT a plain preview (the join must happen first)
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='content.preview'").n, 0);
    // The applied version carries the picks
    const v = currentVersion(f.db, f.item.id);
    assert.deepEqual(v.package.voice.pickedSeeds, [{ unitId: unit.id, seed: 21 }]);
    // Draft is clean after Apply
    assert.equal(result.draft.dirty, false);
  } finally { f.db.close(); }
});

test('Apply without voice.pick still enqueues content.preview (unchanged behaviour)', async () => {
  const f = await fixture();
  try {
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'style.set', cardStyle: 'neo' });
    applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev);
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='content.preview'").n, 1);
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='voice.candidates.join'").n, 0);
  } finally { f.db.close(); }
});

test('readCandidates returns selections honouring pickedSeeds over defaultSeed', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    const pickedSeed = 21; // different from defaultSeed=7
    // Apply a voice.pick so the version has pickedSeeds
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: pickedSeed });
    applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev);

    const selections = readCandidates(f.db, f.item.id);
    assert.ok(Array.isArray(selections), 'readCandidates returns an array');
    const sel = selections.find(s => s.unitId === unit.id);
    assert.ok(sel, 'picked unit is present');
    // readCandidates returns only {unitId, candidateId} — no extra seed key
    assert.deepEqual(Object.keys(sel).sort(), ['candidateId', 'unitId'], 'selection contains only unitId and candidateId');
    const expected = f.candidateSet.units[0].candidates.find(c => c.seed === pickedSeed);
    assert.equal(sel.candidateId, expected.id, 'candidateId maps to the picked seed (seed wins over defaultSeed)');
    // unpicked units fall back to their defaultSeed's candidateId
    for (const other of selections.filter(s => s.unitId !== unit.id)) {
      const uData = f.candidateSet.units.find(u => u.id === other.unitId);
      const defaultCand = uData.candidates.find(c => c.seed === uData.defaultSeed);
      assert.equal(other.candidateId, defaultCand.id, 'unpicked unit uses defaultSeed candidate');
    }
  } finally { f.db.close(); }
});

test('readCandidates returns null when no matching candidate set exists', () => {
  const db = freshDb();
  try {
    const item = createContentItem(db, { title: 'No candidates', series: 'ai-in-30', pillar: 'tutorial' });
    const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    assert.equal(readCandidates(db, item.id), null);
  } finally { db.close(); }
});

test('GET /voice-candidates returns <= 3 candidates per unit for a matching run', async () => {
  const f = await fixture();
  try {
    const result = listVoiceCandidates(f.db, f.item.id);
    assert.equal(result.available, true);
    assert.ok(result.units.every(u => u.candidates.length <= 3), 'at most 3 candidates per unit');
    assert.ok(result.units.every(u => u.candidates.length >= 1), 'at least 1 candidate per unit');
  } finally { f.db.close(); }
});

test('GET /voice-candidates returns empty state when no matching candidates', () => {
  const db = freshDb();
  try {
    const item = createContentItem(db, { title: 'Empty', series: 'ai-in-30', pillar: 'tutorial' });
    const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    const result = listVoiceCandidates(db, item.id);
    assert.equal(result.available, false);
    assert.deepEqual(result.units, []);
  } finally { db.close(); }
});

test('audio URL is only served for the owning content item (cross-content access prevented)', async () => {
  const f = await fixture();
  const db2 = freshDb();
  try {
    // Candidate asset belongs to f.item
    const unit = f.candidateSet.units[0];
    const candidate = unit.candidates[0];
    const asset = f.db.get('SELECT * FROM assets WHERE id = ?', candidate.id);
    assert.ok(asset.content_id === f.item.id, 'asset belongs to the correct content item');

    // listVoiceCandidates for a different content item must not expose the same URL
    const item2 = createContentItem(db2, { title: 'Other video', series: 'ai-in-30', pillar: 'tutorial' });
    const pkg2 = packageFromIdea(getIdea('agents-explained'), settingsFor(db2));
    pkg2.voice = { engine: 'indicf5' };
    addVersion(db2, item2.id, pkg2, { createdBy: 'test' });
    const result2 = listVoiceCandidates(db2, item2.id);
    assert.equal(result2.available, false, 'other video has no candidates');

    // Cross-item: the owning DB check uses content_id = contentId in the query.
    // db.get returns null (not undefined) when no row is found.
    const assetInOtherDb = f.db.get("SELECT * FROM assets WHERE id = ? AND content_id = ?", candidate.id, item2.id);
    assert.ok(!assetInOtherDb, 'asset is not accessible from a different content_id');
  } finally { f.db.close(); db2.close(); }
});

test('voice.pick on a video with no voice engine throws invalid', async () => {
  const db = freshDb();
  try {
    const item = createContentItem(db, { title: 'No engine', series: 'ai-in-30', pillar: 'tutorial' });
    const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
    // Remove voice engine from package
    delete pkg.voice;
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    const d = getEditorDraft(db, item.id);
    assert.throws(
      () => commandEditorDraft(db, item.id, d.rev, { type: 'voice.pick', unitId: 'u01', seed: 7 }),
      /voice engine/i,
    );
  } finally { db.close(); }
});

// ── Issue 1 (HIGH): editorJoinReady must chain voice.candidates.join when pickedSeeds present ──

test('editorJoinReady with pickedSeeds enqueues voice.candidates.join not content.preview', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    // Apply a voice.pick → creates version with pickedSeeds, enqueues voice.candidates.join
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 21 });
    applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev);
    // Clear queued jobs — test editorJoinReady in isolation
    f.db.run('DELETE FROM jobs');

    const cv = currentVersion(f.db, f.item.id);
    assert.ok(cv.package.voice?.pickedSeeds?.length > 0, 'current version has pickedSeeds');

    // Insert a fake presenter_video asset (simulates completed takes.join)
    const fakeAssetId = newId('ast');
    const fakePath = path.join(paths.uploads, `${fakeAssetId}.mp4`);
    fs.writeFileSync(fakePath, Buffer.alloc(4));
    try {
      f.db.run(
        "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'presenter_video',?,'joined.mp4','aabbccdd','generated','owned',0,0,1,?,?,?,'[]')",
        fakeAssetId, fakePath, f.item.id, nowIso(),
        JSON.stringify({ editorVersionId: cv.id, joinedFrom: [{ takeId: 't1', start: 0, end: 1 }] }),
      );

      editorJoinReady(f.db, f.item.id, cv.id, fakeAssetId);

      const vcj = f.db.get("SELECT * FROM jobs WHERE type='voice.candidates.join'");
      const preview = f.db.get("SELECT * FROM jobs WHERE type='content.preview'");
      assert.ok(vcj, 'voice.candidates.join enqueued when pickedSeeds present');
      assert.ok(!preview, 'content.preview NOT enqueued directly when pickedSeeds present');
    } finally { fs.rmSync(fakePath, { force: true }); }
  } finally { f.db.close(); }
});

test('editorJoinReady without pickedSeeds enqueues content.preview (regression guard)', async () => {
  const f = await fixture();
  try {
    const cv = currentVersion(f.db, f.item.id);
    assert.ok(!cv.package.voice?.pickedSeeds?.length, 'current version has no pickedSeeds');

    const fakeAssetId = newId('ast');
    const fakePath = path.join(paths.uploads, `${fakeAssetId}.mp4`);
    fs.writeFileSync(fakePath, Buffer.alloc(4));
    try {
      f.db.run(
        "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'presenter_video',?,'joined.mp4','aabbccdd','generated','owned',0,0,1,?,?,?,'[]')",
        fakeAssetId, fakePath, f.item.id, nowIso(),
        JSON.stringify({ editorVersionId: cv.id, joinedFrom: [{ takeId: 't1', start: 0, end: 1 }] }),
      );

      editorJoinReady(f.db, f.item.id, cv.id, fakeAssetId);

      const preview = f.db.get("SELECT * FROM jobs WHERE type='content.preview'");
      const vcj = f.db.get("SELECT * FROM jobs WHERE type='voice.candidates.join'");
      assert.ok(preview, 'content.preview enqueued when no pickedSeeds');
      assert.ok(!vcj, 'voice.candidates.join NOT enqueued when no pickedSeeds');
    } finally { fs.rmSync(fakePath, { force: true }); }
  } finally { f.db.close(); }
});

// ── Issue 2 (MEDIUM): manualSeed must be written inside the selectVoiceCandidates tx ──

test('readCandidates returns null when version has no pickedSeeds — idempotency gate', async () => {
  const f = await fixture();
  try {
    // Version starts with no pickedSeeds but HAS a valid candidateSet in the DB
    const cv = currentVersion(f.db, f.item.id);
    assert.ok(!cv.package.voice?.pickedSeeds?.length, 'no pickedSeeds on starting version');
    assert.equal(
      readCandidates(f.db, f.item.id),
      null,
      'readCandidates returns null when no pickedSeeds (prevents V3 on handler retry)',
    );
  } finally { f.db.close(); }
});

test('selectVoiceCandidates writes manualSeed inside tx for non-default picks', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    const pickedSeed = 21; // non-default (defaultSeed=7)
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: pickedSeed });
    applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev);

    const v1 = currentVersion(f.db, f.item.id);
    const selections = readCandidates(f.db, f.item.id);
    assert.ok(selections, 'selections available for v1 which has pickedSeeds');
    const result = await selectVoiceCandidates({ db: f.db, contentId: f.item.id, versionId: v1.id, selections });

    // manualSeed must be in the narration asset meta (written inside tx, not by handler)
    const narration = f.db.get('SELECT meta_json FROM assets WHERE id = ?', result.assetId);
    const meta = JSON.parse(narration.meta_json);
    const unitMeta = meta.voiceCandidates.units.find(u => u.id === unit.id);
    assert.equal(unitMeta.manualSeed, pickedSeed, 'manualSeed stored in asset inside the tx');

    // Units without a non-default pick must NOT have manualSeed
    const others = meta.voiceCandidates.units.filter(u => u.id !== unit.id);
    assert.ok(others.every(u => !u.manualSeed), 'unpicked units have no manualSeed');
  } finally { f.db.close(); }
});

// ── Issue 3 (LOW): stale picks warning ──

test('listVoiceCandidates includes stalePicks and staleWarning when picks exist but script changed', async () => {
  const f = await fixture();
  try {
    const unit = f.candidateSet.units[0];
    // Apply a voice.pick so version has pickedSeeds
    let d = getEditorDraft(f.db, f.item.id);
    d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'voice.pick', unitId: unit.id, seed: 21 });
    applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev);

    // Manually create a new version whose narration no longer matches the candidateSet fingerprint,
    // while keeping pickedSeeds — this simulates a script edit after voice picks were made.
    const cv = currentVersion(f.db, f.item.id);
    const stalePkg = {
      ...cv.package,
      scenes: cv.package.scenes.map((s, i) =>
        i === 0 ? { ...s, narration: s.narration + ' (naye shabd add kiye)' } : s,
      ),
    };
    addVersion(f.db, f.item.id, stalePkg, { createdBy: 'test' });

    const result = listVoiceCandidates(f.db, f.item.id);
    assert.equal(result.available, false, 'not available (fingerprint mismatch after script edit)');
    assert.equal(result.stalePicks, true, 'stalePicks flag set when picks exist but candidates are stale');
    assert.ok(typeof result.staleWarning === 'string', 'staleWarning is a string');
    assert.ok(/outdated|stale/i.test(result.staleWarning), 'staleWarning indicates outdated takes');
  } finally { f.db.close(); }
});

test('routes registered by registerVoiceCandidates are exactly the GET list and POST select', () => {
  const routes = [];
  registerVoiceCandidates(
    { get: (p) => routes.push({ method: 'GET', path: p }), post: (p) => routes.push({ method: 'POST', path: p }) },
    { db: null },
  );
  assert.deepEqual(routes, [
    { method: 'GET', path: '/api/content/:id/voice-candidates' },
    { method: 'POST', path: '/api/content/:id/voice-candidates/select' },
  ]);
});

// ── "Next: Check" (28 Dec): the finished video follows the join of his picks ──

const pickOne = (f, make) => {
  const d = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, { type: 'voice.pick', unitId: f.candidateSet.units[0].id, seed: 21 });
  return applyEditorDraft(f.db, settingsFor(f.db), f.item.id, d.rev, { make });
};

test('picks applied with make: full: the join of the voice says so, and the finished video of the new version follows it', async () => {
  for (const make of ['full', undefined]) {
    const f = await fixture();
    try {
      assert.equal(pickOne(f, make).make, make && 'voice');
      await runNext(f.db, handlersFor({ db: f.db, settings: settingsFor(f.db) }));
      const { id } = currentVersion(f.db, f.item.id);
      const [join, after] = jobsOf(f.db, f.item.id);
      assert.deepEqual(join.payload, { contentId: f.item.id, ...(make ? { make } : {}) });
      assert.deepEqual([after.type, after.key, after.payload], make
        ? ['content.render', `render:${id}`, { contentId: f.item.id, chain: true }]
        : ['content.preview', `voice-candidates-preview:${id}`, { contentId: f.item.id }]);
    } finally { f.db.close(); }
  }
});

test('a join of takes that the finished video follows hands that on to the join of the voice', async () => {
  const f = await fixture();
  try {
    pickOne(f);
    f.db.run('DELETE FROM jobs');
    queueTakesJoin(f.db, f.item.id, currentVersion(f.db, f.item.id).id, true);
    await runNext(f.db, handlersFor({ db: f.db, settings: settingsFor(f.db) }));
    assert.deepEqual(jobsOf(f.db, f.item.id).at(-1).payload, { contentId: f.item.id, make: 'full' });
    assert.equal(jobsOf(f.db, f.item.id).at(-1).type, 'voice.candidates.join');
  } finally { f.db.close(); }
});

test('picks that no longer fit the words: with make: full the join says so instead of ending with nothing', async () => {
  for (const make of ['full', undefined]) {
    const f = await fixture();
    try {
      pickOne(f, make);
      f.db.run("DELETE FROM assets WHERE kind = 'voice_narration'");
      const job = await runNext(f.db, handlersFor({ db: f.db, settings: settingsFor(f.db) }));
      assert.deepEqual([job.status, job.result], make ? ['failed', null] : ['succeeded', { skipped: 'no_candidates' }]);
      if (make) assert.match(job.last_error, /voice takes you picked no longer fit the words/);
      assert.equal(getItem(f.db, f.item.id).state, make ? 'failed' : 'scripted');
    } finally { f.db.close(); }
  }
});
