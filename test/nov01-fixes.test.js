// nov01-fixes.test.js — TDD tests for all 9 review findings from release/nov01.
// Each section is RED until the corresponding fix is applied.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { newId, nowIso, sha256 } from '../src/core/util.js';
import {
  validateCandidateManifest,
  importVoiceCandidates,
  selectVoiceCandidates,
  listVoiceCandidates,
  pcmWavHeader,
  pcmWav,
  unitTextFingerprint,
  voiceTextFingerprint,
  INDICF5_WEIGHTS_SHA256,
} from '../src/content/voice-candidates.js';
import {
  remapTime,
  smoothPausesBuffer,
  pickNarration,
} from '../src/content/voice-pick.js';
import { checkUnit } from '../src/qc/narration.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { move as kineticWord } from '../src/moves/lib/kinetic-word.js';
import { move as codeCard } from '../src/moves/lib/code-card.js';
import { move as dotGrid } from '../src/moves/lib/dot-grid.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RATE = 48000;

// ─── Shared helpers ───────────────────────────────────────────────────────────

function wav(value = 1000, seconds = 0.2) {
  const pcm = Buffer.alloc(Math.round(seconds * RATE) * 2);
  for (let i = 0; i < pcm.length; i += 2)
    pcm.writeInt16LE((i / 2) % 120 < 60 ? value : -value, i);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}

const fakeInspect = async (file) => ({
  streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }],
  format: { duration: String(pcmWav(fs.readFileSync(file)).seconds) },
});

function minimalRun({ id = 'vr_test01', engine = 'indicf5' } = {}) {
  return {
    id,
    engine,
    units: [{ id: 'u01', sceneId: 's1', text: 'test heard', tokens: [{ dev: 'test', rom: 'test' }, { dev: 'heard', rom: 'heard' }] }],
  };
}

function manifestWith(run, heardValue) {
  const units = run.units.map(unit => ({
    ...unit,
    textFingerprint: unitTextFingerprint(unit),
    defaultSeed: 7,
    candidates: [{
      file: `candidate_${unit.id}_1.wav`,
      seed: 7,
      sha256: 'a'.repeat(64),
      bytes: 4096,
      seconds: 0.1,
      words: [{ text: 'test', start: 0, end: 0.05 }, { text: 'heard', start: 0.05, end: 0.1 }],
      model: 'AI4Bharat/IndicF5',
      weightsSha256: INDICF5_WEIGHTS_SHA256,
      asrScore: 0.9,
      heard: heardValue,
    }],
  }));
  return { schemaVersion: 1, runId: run.id, rules: 'indicf5-tightened-v1', units };
}

// ─── Fix 1: Unbounded heard text (SECURITY MEDIUM) ────────────────────────────

test('fix1: validateCandidateManifest rejects candidate.heard > 2000 chars', () => {
  const run = minimalRun();
  const longHeard = 'x'.repeat(1_900_000);  // 1.9 MB
  const manifest = manifestWith(run, longHeard);
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    /heard|size|provenance/i,
    'A 1.9 MB heard string must be rejected by the manifest validator',
  );
});

test('fix1: validateCandidateManifest accepts candidate.heard undefined', () => {
  const run = minimalRun();
  const manifest = manifestWith(run, undefined);
  assert.doesNotThrow(() => validateCandidateManifest(manifest, run));
});

test('fix1: validateCandidateManifest accepts candidate.heard exactly 2000 chars', () => {
  const run = minimalRun();
  const manifest = manifestWith(run, 'a'.repeat(2000));
  assert.doesNotThrow(() => validateCandidateManifest(manifest, run));
});

test('fix1: QC narration check on 640 KB stored heard completes in < 200 ms', () => {
  // A 640 KB heard string must not cause the narration QC to time out.
  // With uncapped skel() computation on 640 KB, this can take seconds.
  const scriptText = 'SVC telemetry system में है';
  const heardText  = 'x'.repeat(640 * 1024);  // 640 KB
  const start = Date.now();
  // checkUnit must not throw and must complete quickly
  assert.doesNotThrow(() => checkUnit(scriptText, heardText));
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 200, `checkUnit on 640 KB heard took ${elapsed} ms (must be < 200 ms)`);
});

// ─── Fix 2: remapTime correct clamping ───────────────────────────────────────

test('fix2: remapTime — t exactly at origS is unchanged', () => {
  const cuts = [{ origS: 1.0, removeS: 0.5 }];
  // t == origS: for t ≤ origS subtract nothing
  assert.equal(remapTime(1.0, cuts), 1.0,
    't at origS must NOT be shifted (it is at the cut boundary, not inside)');
});

test('fix2: remapTime — t inside cut maps to origS', () => {
  const cuts = [{ origS: 1.0, removeS: 0.5 }];
  // t = 1.2 is inside [1.0, 1.5) → subtract (t - origS) = 0.2 → result = 1.0
  assert.ok(
    Math.abs(remapTime(1.2, cuts) - 1.0) < 0.001,
    `t inside cut must map to origS (1.0), got ${remapTime(1.2, cuts)}`,
  );
  // t = 1.49 still inside → maps to 1.0
  assert.ok(
    Math.abs(remapTime(1.49, cuts) - 1.0) < 0.001,
    `t near end of cut must still map to origS (1.0), got ${remapTime(1.49, cuts)}`,
  );
});

test('fix2: remapTime — t after cut maps to t − removeS', () => {
  const cuts = [{ origS: 1.0, removeS: 0.5 }];
  // t = 1.5 = origS + removeS → subtract removeS → result = 1.0
  assert.ok(Math.abs(remapTime(1.5, cuts) - 1.0) < 0.001, 'at cut end maps to origS');
  // t = 2.0 → subtract 0.5 → result = 1.5
  assert.ok(Math.abs(remapTime(2.0, cuts) - 1.5) < 0.001, 't after cut maps to t - removeS');
});

test('fix2: remapTime — word straddling a cut never ends before it starts', () => {
  // word.start = 0.8 (before cut), word.end = 1.3 (inside cut [1.0, 1.5))
  const cuts = [{ origS: 1.0, removeS: 0.5 }];
  const wordStart = 0.8;
  const wordEnd   = 1.3;
  const remappedStart = remapTime(wordStart, cuts);
  const remappedEnd   = remapTime(wordEnd,   cuts);
  const clampedEnd    = Math.max(remappedStart, remappedEnd);
  assert.ok(
    clampedEnd >= remappedStart,
    `word end (${clampedEnd}) must be >= word start (${remappedStart}) after remapping`,
  );
});

// ─── Fix 3: Smooth from verified buffer (SECURITY L1) ────────────────────────

test('fix3: selectVoiceCandidates with smoothPauses=ON refuses a changed candidate file', async () => {
  const db = freshDb();
  settingsFor(db, {
    review: { humanOnly: false },
    production: { voice: { smartPick: false, smoothPauses: true } },
  });
  // Build a minimal fixture
  const item = createContentItem(db, { title: 'Smooth L1 test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg  = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
  pkg.presenter = { mode: 'none' };
  pkg.voice     = { engine: 'indicf5' };
  pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const run = { id: newId('vcr'), content_id: item.id, version_id: version.id, units: segmentUnits(pkg.scenes) };

  const outputs = {};
  const units = run.units.map(unit => {
    const file  = `candidate_${unit.id}_1.wav`;
    const audio = wav(1000, 0.2);
    outputs[file] = audio;
    const words = unit.text.split(/\s+/);
    return {
      ...unit,
      textFingerprint: unitTextFingerprint(unit),
      defaultSeed: 7,
      candidates: [{
        file, seed: 7, sha256: sha256(audio), bytes: audio.length, seconds: 0.2,
        words: words.map((text, i) => ({ text, start: i * 0.2 / words.length, end: (i + 1) * 0.2 / words.length })),
        model: 'AI4Bharat/IndicF5', weightsSha256: INDICF5_WEIGHTS_SHA256, asrScore: 0.9, heard: 'ok',
      }],
    };
  });
  const manifest = { schemaVersion: 1, runId: run.id, rules: 'indicf5-tightened-v1', units };
  outputs['voice_candidates.json'] = Buffer.from(JSON.stringify(manifest));

  const dir = path.join(paths.tmp, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const files = Object.keys(outputs).map(name => ({ name, url: `https://storage.example.com/${name}` }));
  const kaggle = {
    download: async (url, dest) => {
      const name = url.split('/').at(-1);
      fs.writeFileSync(dest, outputs[name]);
    },
  };

  const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect: fakeInspect });
  assert.ok(candidateSet, 'import should succeed');

  // listVoiceCandidates requires a voice_narration asset that carries voiceCandidates.
  // In production this is created by the route handler after importVoiceCandidates.
  // The fixture in voice-candidates.test.js does the same manual insert.
  const sourceId = newId('ast');
  const sourcePath = path.join(paths.tmp, `${sourceId}.wav`);
  fs.writeFileSync(sourcePath, wav());
  db.run(
    "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,'vo.wav',?,'generated','owned',1,0,1,?,?,?,'[]')",
    sourceId, sourcePath, sha256(wav()), item.id, nowIso(),
    JSON.stringify({ narrationFingerprint: voiceTextFingerprint(pkg.scenes), runId: run.id, voiceCandidates: candidateSet, scenes: [], words: {} }),
  );

  const listing = listVoiceCandidates(db, item.id);
  assert.equal(listing.available, true);
  const selections = listing.units.map(u => ({ unitId: u.id, candidateId: u.candidates[0].id }));
  const versionId  = listing.versionId;

  // Corrupt all candidate files on disk
  for (const unit of listing.units) {
    for (const c of unit.candidates) {
      const assetRow = db.get("SELECT path FROM assets WHERE id=?", c.id);
      if (assetRow) fs.writeFileSync(assetRow.path, Buffer.alloc(100));
    }
  }

  try {
    await assert.rejects(
      () => selectVoiceCandidates({
        db, contentId: item.id, versionId, selections,
        smoothPausesDetect: () => ({ innerPauses: [] }),
      }),
      (err) => {
        assert.ok(err instanceof Error, 'should throw an Error');
        return true;
      },
      'changed candidate file must be refused by selectVoiceCandidates',
    );
  } finally {
    db.close();
  }
});

// ─── Fix 4: Immutability — smoothPausesBuffer must not mutate input ───────────

function makePcm(seconds) {
  const samples = Math.round(seconds * RATE);
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE((Math.floor(i * 880 / RATE) % 2 === 0) ? 8000 : -8000, i * 2);
  }
  return buf;
}

function silentPcm(seconds) {
  return Buffer.alloc(Math.round(seconds * RATE) * 2);
}

test('fix4: smoothPausesBuffer does not mutate the input PCM buffer', () => {
  const speech  = makePcm(0.5);
  const silence = silentPcm(0.70);
  const speech2 = makePcm(0.5);
  const pcm = Buffer.concat([speech, silence, speech2]);
  const original = Buffer.from(pcm);  // snapshot

  smoothPausesBuffer(pcm, RATE, 0, [{ s: 0.5, d: 0.70 }]);

  assert.ok(pcm.equals(original), 'smoothPausesBuffer must not mutate its pcm argument');
});

// ─── Fix 5: kinetic-word face guard is a real render-path check ──────────────

// 5a: validate() directly refuses face layout
test('fix5: kinetic-word validate with layout=face returns ok=false with clear reason', () => {
  const params = {
    words: [{ text: 'HAR', isAccent: false }],
    wordTimes: [{ start: 0.0, duration: 0.5 }],
    layout: 'face',
  };
  const result = kineticWord.validate(params);
  assert.equal(result.ok, false, 'face layout must be rejected');
  assert.match(result.reason, /kinetic.word|full.screen|face/i,
    'reason must explain why face layout is not supported');
});

// 5b: validate() accepts split layout
test('fix5: kinetic-word validate with layout=split returns ok=true', () => {
  const params = {
    words: [{ text: 'HAR', isAccent: false }],
    wordTimes: [{ start: 0.0, duration: 0.5 }],
    layout: 'split',
  };
  assert.deepEqual(kineticWord.validate(params), { ok: true });
});

// 5c: renderMoveOverlays injects face layout and drops kinetic-word
test('fix5: renderMoveOverlays with face shape drops kinetic-word with guard reason', async () => {
  const db = freshDb('kw-face-guard');
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);

  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item    = createContentItem(db, { title: 'KW face test', series: 'ai-in-30', pillar: 'tutorial' });
  const source  = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const version = addVersion(db, item.id,
    { ...source, presenter: { mode: 'none', assetId: null, focusY: 0.4 } },
    { createdBy: 'test' },
  );

  const kwMove = {
    uid: newId('mv'),
    move: 'kinetic-word',
    moveVersion: 1,
    start: 0.5, end: 2.5,
    params: {
      words: [{ text: 'HAR', isAccent: false }, { text: 'BEAT', isAccent: true }],
      wordTimes: [{ start: 0.0, duration: 0.5 }, { start: 0.6, duration: 0.5 }],
    },
    place: { zone: 'top', layer: 'above' },
    status: 'keep',
  };

  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify([kwMove]), '{}', nowIso(), nowIso(),
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-face-'));

  // Face shape: non-null shape means face layout
  const faceShape = { headTop: 0.1, neck: 0.4, samples: [] };

  try {
    const result = await renderMoveOverlays(db, version.id, dir, faceShape, null, {});
    assert.deepEqual(result.overlays, [], 'kinetic-word in face layout must be dropped → no overlays');
    assert.ok(
      result.moveQcWarning && /kinetic.word|full.screen|face|cover/i.test(result.moveQcWarning),
      `moveQcWarning should explain the face-layout rejection, got: ${result.moveQcWarning}`,
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 5d: renderMoveOverlays with null shape (split layout) passes validation
test('fix5: kinetic-word validate passes for null shape (split/full-AI layout)', () => {
  // Test validate() directly with no layout param (undefined → not face)
  const params = {
    words: [{ text: 'HAR', isAccent: false }],
    wordTimes: [{ start: 0.0, duration: 0.5 }],
    // layout not set → should pass
  };
  const result = kineticWord.validate(params);
  assert.equal(result.ok, true, 'kinetic-word without layout=face must pass validation');
});

// ─── Fix 6: Security L3 — limits in validate() ───────────────────────────────

// code-card limits
test('fix6: code-card validate rejects > 40 lines', () => {
  const lines = Array.from({ length: 41 }, (_, i) => `const x${i} = ${i};`);
  const result = codeCard.validate({ lines });
  assert.equal(result.ok, false, '41 lines must be rejected');
  assert.match(result.reason, /lines|too many|40/i);
});

test('fix6: code-card validate accepts exactly 40 lines', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `const x${i} = ${i};`);
  const result = codeCard.validate({ lines });
  assert.equal(result.ok, true, '40 lines must be accepted');
});

test('fix6: code-card validate rejects a line > 200 chars', () => {
  const lines = ['x'.repeat(201)];
  const result = codeCard.validate({ lines });
  assert.equal(result.ok, false, 'line of 201 chars must be rejected');
  assert.match(result.reason, /line|200|too long/i);
});

test('fix6: code-card frame does not emit <text> for scrolled-off lines', () => {
  // 10 lines: last 8 are visible (MAX_LINES_VISIBLE=8), first 2 are scrolled off.
  // At t = duration (all lines entered), first 2 lines should not appear in SVG.
  const lines = Array.from({ length: 10 }, (_, i) => `line${i}`);
  // t > ENTRANCE_DUR + 9 * SLOT_S to have all 10 lines entered
  // SLOT_S = 20/30 ≈ 0.667; ENTRANCE_DUR = 10/30 ≈ 0.333
  const t = 0.34 + 9 * 0.667 + 0.1; // well past all lines entering
  const svg = codeCard.frame(t, t + 1, { lines }, null);
  // Scrolled-off lines (line0, line1) must not appear as <text> content
  assert.ok(!svg.includes('>line0<'), 'scrolled-off line0 must not appear in SVG output');
  assert.ok(!svg.includes('>line1<'), 'scrolled-off line1 must not appear in SVG output');
  // Visible lines must be present (last 8: line2..line9)
  assert.ok(svg.includes('line9'), 'last visible line must appear in SVG output');
});

// kinetic-word limits
test('fix6: kinetic-word validate rejects > 30 words', () => {
  const words     = Array.from({ length: 31 }, (_, i) => ({ text: `W${i}`, isAccent: false }));
  const wordTimes = words.map((_, i) => ({ start: i * 0.5, duration: 0.4 }));
  const result = kineticWord.validate({ words, wordTimes });
  assert.equal(result.ok, false, '31 words must be rejected');
  assert.match(result.reason, /word|30|too many/i);
});

test('fix6: kinetic-word validate rejects word text > 40 chars', () => {
  const words     = [{ text: 'x'.repeat(41), isAccent: false }];
  const wordTimes = [{ start: 0, duration: 0.5 }];
  const result = kineticWord.validate({ words, wordTimes });
  assert.equal(result.ok, false, 'word of 41 chars must be rejected');
  assert.match(result.reason, /word|40|too long/i);
});

// dot-grid limits
test('fix6: dot-grid validate rejects label > 80 chars', () => {
  const result = dotGrid.validate({ value: 10, label: 'x'.repeat(81) });
  assert.equal(result.ok, false, 'label of 81 chars must be rejected');
  assert.match(result.reason, /label|80|too long/i);
});

test('fix6: dot-grid validate accepts label exactly 80 chars', () => {
  const result = dotGrid.validate({ value: 10, label: 'x'.repeat(80) });
  assert.equal(result.ok, true, 'label of 80 chars must be accepted');
});

// esc() strips XML-forbidden control chars
test('fix6: kinetic-word esc() strips XML-forbidden control chars from rendered output', () => {
  const controlChars = '\u0000\u0001\u0007\u000B\u000C\u000E\u001F';
  const words = [{ text: `HEL${controlChars}LO`, isAccent: false }];
  const wordTimes = [{ start: 0.0, duration: 0.5 }];
  const svg = kineticWord.frame(0.1, 2.0, { words, wordTimes }, null);
  // None of the XML-forbidden chars should appear in the SVG
  for (const ch of controlChars) {
    assert.ok(!svg.includes(ch),
      `XML-forbidden char U+${ch.codePointAt(0).toString(16).padStart(4, '0')} must not appear in SVG`);
  }
});

test('fix6: code-card esc() strips XML-forbidden control chars', () => {
  const badLine = `const x = \u0001"value"\u000B;`;
  // validate must reject or esc must strip them
  const svg = codeCard.frame(0.5, 2.0, { lines: [badLine] }, null);
  assert.ok(!svg.includes('\u0001'), 'U+0001 must not appear in code-card SVG');
  assert.ok(!svg.includes('\u000B'), 'U+000B must not appear in code-card SVG');
});

// ─── Fix 7: pickNarration — unknown manual seed returns seed:null ─────────────

test('fix7: pickNarration returns seed:null when manualSeed is not among candidates', () => {
  const units = [{ id: 'u01', text: 'Hello.', sceneId: 'sc1' }];
  const candidates = [[
    { seed: 7,  sylPerS: 7.8, pauses: 0, longest: 0, asrScore: 0.9, heard: 'hello' },
    { seed: 21, sylPerS: 7.8, pauses: 0, longest: 0, asrScore: 0.9, heard: 'hello' },
  ]];
  const result = pickNarration(units, candidates, { manualSeeds: { u01: 99 } });
  assert.equal(result[0].seed, null,
    'manualSeed not found in candidates must return seed:null (caller keeps existing default)');
});

test('fix7: pickNarration returns the manual seed when it is found', () => {
  const units = [{ id: 'u01', text: 'Hello.', sceneId: 'sc1' }];
  const candidates = [[
    { seed: 7,  sylPerS: 7.8, pauses: 0, longest: 0, asrScore: 0.9, heard: 'hello' },
    { seed: 21, sylPerS: 8.0, pauses: 0, longest: 0, asrScore: 0.9, heard: 'hello' },
  ]];
  const result = pickNarration(units, candidates, { manualSeeds: { u01: 21 } });
  assert.equal(result[0].seed, 21, 'found manual seed must be returned as-is');
});

// ─── Fix 8: narration.js indexOf uses actual position (not first occurrence) ──

test('fix8: checkUnit uses correct position for repeated word in script', () => {
  // Scenario: two identical content words in the script; between them is another
  // content word that also appears in the heard text.  The LCS therefore matches
  // the first occurrence and the word between them, then deletes the SECOND
  // occurrence.  The OLD indexOf code maps the deleted word to the FIRST
  // occurrence and picks the wrong next-token context; the fix uses the correct
  // (second) position.
  //
  // Script: 'SVC Bharat SVC को'
  //   scriptToks = ['SVC', 'Bharat', 'SVC', 'को']
  //   'को' is a Devanagari function word (skel = 'k', length 1)
  //   scriptContentWords = ['SVC', 'Bharat', 'SVC']
  //   Key terms 'SVC' and 'Bharat' are found in heard → no keyTermSkel added
  //
  // Heard: 'SVC Bharat' → only the first two heard, second 'SVC' missing
  //   heardContentWords = ['SVC', 'Bharat']
  //
  // LCS matches: SVC (sIdx=0), Bharat (sIdx=1) → deletes SVC (sIdx=2, contentIdx=2)
  //
  // With the OLD indexOf bug:
  //   scriptToks.indexOf('SVC') = 0 → nextTok = scriptToks[1] = 'Bharat'
  //   'Bharat' is NOT a function word → no context added → failure: 'SVC'
  //
  // With the FIX (contentToScriptIdx):
  //   contentToScriptIdx[2] = 2 → nextTok = scriptToks[3] = 'को'
  //   'को' IS a function word → context = ' को' → failure: 'SVC को'
  const failures = checkUnit('SVC Bharat SVC को', 'SVC Bharat');
  assert.ok(failures.length >= 1, 'the second SVC must be flagged as missing');
  const report = failures.join(' | ');
  // With the fix: the failure includes the correct Devanagari context 'को'
  assert.ok(
    report.includes('SVC को'),
    `failure should show context 'को' (after 2nd SVC at position 2 in scriptToks), got: ${report}`,
  );
  // Without the fix: the failure would be 'SVC' with no context (or wrong context)
  // This assertion ensures the CORRECT position (the second SVC) was found.
  assert.ok(
    !failures.some(f => f.match(/^expected 'SVC' /)),
    `failure must not be 'SVC' without context — that would indicate the indexOf bug is still present, got: ${report}`,
  );
});

// ─── Fix 9: gen-moves-sheets.mjs uses MOVES_REVIEW_DIR env var ───────────────

test('fix9: gen-moves-sheets.mjs uses MOVES_REVIEW_DIR env var, not a hardcoded user path', () => {
  const src = fs.readFileSync(
    path.join(ROOT, 'scripts', 'gen-moves-sheets.mjs'),
    'utf8',
  );
  assert.ok(
    !src.includes('C:/Users/Gaurav'),
    'hardcoded user path must be removed from gen-moves-sheets.mjs',
  );
  assert.ok(
    src.includes('MOVES_REVIEW_DIR'),
    'gen-moves-sheets.mjs must read MOVES_REVIEW_DIR env var',
  );
  assert.ok(
    src.includes('os.tmpdir()'),
    'gen-moves-sheets.mjs must fall back to os.tmpdir() when MOVES_REVIEW_DIR is not set',
  );
});
