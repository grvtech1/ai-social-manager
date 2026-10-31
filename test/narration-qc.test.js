// Tests for src/qc/narration.js
// TDD: these tests were written BEFORE the implementation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { skel, skelRatio, narrationMatchesScriptCheck } from '../src/qc/narration.js';

// ── skel() ───────────────────────────────────────────────────────────────────

test('skel: pure Latin text — strips vowels (incl h/y), deduplicates, applies substitutions', () => {
  assert.equal(skel('SVC'), 'svk');   // C not before h → k
  assert.equal(skel('PHP'), 'fp');    // ph→f, p stays: 'fp'
  assert.equal(skel('API'), 'p');     // A,I = vowels stripped, P stays
  // tion→shn; c before s → k ('ak'+'shn'); strip aeiouhy: 'a' and 'h' stripped → 'ksn'
  assert.equal(skel('action'), 'ksn');
  assert.equal(skel(''), '');
  assert.equal(skel('123'), '');      // digits stripped
});

test('skel: Devanagari consonants map to their Roman skeleton', () => {
  // कर्सर: क→k, र→r, ् skipped, स→s, र→r → 'krsr'; no vowels to strip; no dedup → 'krsr'
  assert.equal(skel('कर्सर'), 'krsr');
  // चला: च→'ch', ल→'l', ा(matra)→output as-is; skel strips non-a-z and then h → 'cl'
  assert.equal(skel('चला'), 'cl');
  // एस वी सी: ए→'ए'(non-cons,output), स→'s', व→'v', ी→matra, स→'s', ी→matra
  // after strip non-a-z: 'svs', strip vowels: no vowels in 'svs' → 'svs'
  assert.equal(skel('एस वी सी'), 'svs');
});

test('skel: nukta characters use nukta mapping', () => {
  assert.equal(skel('ज़'), 'j');   // ज + ़ → NUKTA['ज']='z' → z→j
  assert.equal(skel('फ़'), 'f');   // फ + ़ → NUKTA['फ']='f'
  assert.equal(skel('ड़'), 'r');   // ड + ़ → NUKTA['ड']='r'
});

test('skel: consecutive identical characters are deduplicated', () => {
  assert.equal(skel('kk'), 'k');
  assert.equal(skel('ll'), 'l');
  // ssh: 'h' in [aeiouhy] → stripped first → 'ss' → dedup → 's'
  assert.equal(skel('ssh'), 's');
});

test('skel: u14 script skeleton contains cl (from चला)', () => {
  const scriptText = 'तो अब आपको तीन काम करने हैं। पहला, एक कमांड चला के देखो कि एस वी सी टेलीमेट्री वाली की आपके सिस्टम में है या नहीं।';
  const result = skel(scriptText);
  assert.ok(result.length > 10, `skeleton should be non-trivial, got: ${result}`);
  assert.ok(result.includes('cl'), `'cl' (from चला) expected in skeleton '${result}'`);
});

// ── skelRatio() ───────────────────────────────────────────────────────────────

test('skelRatio: identical strings → 1.0', () => {
  assert.equal(skelRatio('abcdef', 'abcdef'), 1.0);
  assert.equal(skelRatio('', ''), 1.0);
});

test('skelRatio: empty vs non-empty → 0', () => {
  assert.equal(skelRatio('abc', ''), 0);
  assert.equal(skelRatio('', 'def'), 0);
});

test('skelRatio: u14 correct take (seed 3) ≥ 0.96 threshold', () => {
  const heard3 = 'तो अब आपको तीन काम करने हैं पहला एक कमांड चला के देखो कि SVC टेलिमेट्री वाली की आपके सिस्टम में है या नहीं';
  const scriptText = 'तो अब आपको तीन काम करने हैं। पहला, एक कमांड चला के देखो कि एस वी सी टेलीमेट्री वाली की आपके सिस्टम में है या नहीं।';
  const ratio = skelRatio(skel(heard3), skel(scriptText));
  assert.ok(ratio >= 0.96, `seed-3 ratio ${ratio.toFixed(4)} must be ≥ 0.96`);
});

test('skelRatio: u14 wrong take (seed 21) < 0.96 threshold — detects laakar/ASVC error', () => {
  const heard21 = 'तो अब आपको तीन काम करने हैं पहला एक command लाकर देखो कि ASVC telemetry वाली की आपके system में है या नहीं';
  const scriptText = 'तो अब आपको तीन काम करने हैं। पहला, एक कमांड चला के देखो कि एस वी सी टेलीमेट्री वाली की आपके सिस्टम में है या नहीं।';
  const ratio = skelRatio(skel(heard21), skel(scriptText));
  assert.ok(ratio < 0.96, `seed-21 ratio ${ratio.toFixed(4)} must be < 0.96 (wrong take detected)`);
});

// ── narrationMatchesScriptCheck() ────────────────────────────────────────────

function makeDb(assetMeta) {
  return {
    get: (sql, id) => {
      if (sql.includes('voice_narration') && id === 'ast_narr_1') {
        return assetMeta != null ? { meta_json: JSON.stringify(assetMeta) } : null;
      }
      return null;
    },
  };
}

function makeVersion(narrationAssetId, _scenes) {
  return {
    package: {
      scenes: _scenes ?? [{ id: 's1', narration: 'This is a test PHP script.' }],
      voice: narrationAssetId ? { narrationAssetId } : {},
    },
  };
}

function makeRender() {
  return { tts_provider: 'indicf5' };
}

test('narrationMatchesScriptCheck: no narrationAssetId → pass with note', () => {
  const db = makeDb(null);
  const version = makeVersion(null);
  const result = narrationMatchesScriptCheck(db, version, makeRender());
  assert.equal(result.id, 'narration.matches_script');
  assert.equal(result.group, 'Voice');
  assert.equal(result.status, 'pass');
  assert.ok(result.detail.length > 0);
});

test('narrationMatchesScriptCheck: asset not found in DB → pass with note', () => {
  const db = makeDb(null);
  const version = makeVersion('ast_narr_1');
  const result = narrationMatchesScriptCheck(db, version, makeRender());
  assert.equal(result.status, 'pass');
});

test('narrationMatchesScriptCheck: no voiceCandidates in asset meta → pass with note', () => {
  const db = makeDb({ narrationFingerprint: 'abc' });
  const version = makeVersion('ast_narr_1');
  const result = narrationMatchesScriptCheck(db, version, makeRender());
  assert.equal(result.status, 'pass');
});

test('narrationMatchesScriptCheck: all units heard text matches → pass', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u1',
        text: 'This PHP script handles the API call.',
        defaultSeed: 1,
        candidates: [{ id: 'c1', seed: 1, heard: 'This PHP script handles the API call.', asrScore: 0.95 }],
      }],
    },
    voiceSelections: [{ unitId: 'u1', candidateId: 'c1' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass');
  assert.equal(result.id, 'narration.matches_script');
});

test('narrationMatchesScriptCheck: missing Latin key term → warn with unit id and term', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u2',
        text: 'Open the PHP terminal and run npm install.',
        defaultSeed: 1,
        candidates: [
          // heard text is missing 'PHP' and 'npm'
          { id: 'c2', seed: 1, heard: 'Open the terminal and run install.', asrScore: 0.70 },
        ],
      }],
    },
    voiceSelections: [{ unitId: 'u2', candidateId: 'c2' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'warn');
  assert.ok(result.detail.includes('u2'), `detail must mention u2: ${result.detail}`);
  assert.ok(
    result.detail.includes('PHP') || result.detail.includes('npm'),
    `detail must name the missing key term: ${result.detail}`
  );
  assert.ok(result.detail.includes('expected'), `detail must say 'expected': ${result.detail}`);
  assert.ok(result.detail.includes('heard'), `detail must say 'heard': ${result.detail}`);
});

test('narrationMatchesScriptCheck: skeleton mismatch on Devanagari-only unit → warn', () => {
  // u14 scenario: pure Devanagari script, wrong take
  const scriptText = 'तो अब आपको तीन काम करने हैं। पहला, एक कमांड चला के देखो कि एस वी सी टेलीमेट्री वाली की आपके सिस्टम में है या नहीं।';
  const wrongHeard = 'तो अब आपको तीन काम करने हैं पहला एक command लाकर देखो कि ASVC telemetry वाली की आपके system में है या नहीं';
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u14',
        text: scriptText,
        defaultSeed: 21,
        candidates: [{ id: 'c14_21', seed: 21, heard: wrongHeard, asrScore: 0.671 }],
      }],
    },
    voiceSelections: [{ unitId: 'u14', candidateId: 'c14_21' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'warn');
  assert.ok(result.detail.includes('u14'), `detail must mention u14: ${result.detail}`);
});

test('narrationMatchesScriptCheck: correct take for u14 does NOT warn', () => {
  const scriptText = 'तो अब आपको तीन काम करने हैं। पहला, एक कमांड चला के देखो कि एस वी सी टेलीमेट्री वाली की आपके सिस्टम में है या नहीं।';
  const correctHeard = 'तो अब आपको तीन काम करने हैं पहला एक कमांड चला के देखो कि SVC टेलिमेट्री वाली की आपके सिस्टम में है या नहीं';
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u14',
        text: scriptText,
        defaultSeed: 3,
        candidates: [{ id: 'c14_3', seed: 3, heard: correctHeard, asrScore: 0.935 }],
      }],
    },
    voiceSelections: [{ unitId: 'u14', candidateId: 'c14_3' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass', `correct take should pass, got: ${result.detail}`);
});

test('narrationMatchesScriptCheck: unit without heard text is skipped, not failed', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u5',
        text: 'Test line.',
        defaultSeed: 1,
        candidates: [{ id: 'c5', seed: 1, heard: null, asrScore: 0.8 }],
      }],
    },
    voiceSelections: [{ unitId: 'u5', candidateId: 'c5' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass');
  assert.ok(result.detail.toLowerCase().includes('skip'), `detail must mention skip: ${result.detail}`);
});

test('narrationMatchesScriptCheck: no voiceSelections → falls back to defaultSeed candidate', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u3',
        text: 'Check the API endpoint.',
        defaultSeed: 7,
        candidates: [
          { id: 'c3_7', seed: 7, heard: 'Check the API endpoint.', asrScore: 0.92 },
          { id: 'c3_3', seed: 3, heard: 'wrong words here', asrScore: 0.5 },
        ],
      }],
    },
    // no voiceSelections field
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass', `default seed has correct heard, should pass: ${result.detail}`);
});

test('narrationMatchesScriptCheck: status is never fail — always warn or pass', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'uX',
        text: 'The PHP framework crashed.',
        defaultSeed: 1,
        candidates: [{ id: 'cX', seed: 1, heard: 'something completely different xyz', asrScore: 0.1 }],
      }],
    },
    voiceSelections: [{ unitId: 'uX', candidateId: 'cX' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.notEqual(result.status, 'fail', 'narration QC must never use fail status');
  assert.equal(result.id, 'narration.matches_script');
  assert.equal(result.group, 'Voice');
});

// ── Integration: real DB path ─────────────────────────────────────────────────
// Tests through the real DB + asset lookup (not a mock of narration.js itself).

test('narrationMatchesScriptCheck: real DB — inserts voice_narration asset, runs check via DB query', () => {
  const db = freshDb();
  // The check only queries the assets table; no content_items row is needed.
  const assetId = newId('ast');
  const candidateSet = {
    units: [
      {
        id: 'u1',
        text: 'The API key is stored in PHP config.',
        defaultSeed: 1,
        candidates: [
          { id: 'c1', seed: 1, heard: 'The API key is stored in PHP config.', asrScore: 0.95 },
        ],
      },
      {
        id: 'u2',
        text: 'Run npm install to set up.',
        defaultSeed: 7,
        candidates: [
          { id: 'c2', seed: 7, heard: 'Run npm install to set up.', asrScore: 0.90 },
        ],
      },
    ],
  };
  const voiceSelections = [
    { unitId: 'u1', candidateId: 'c1' },
    { unitId: 'u2', candidateId: 'c2' },
  ];
  const meta = JSON.stringify({ voiceCandidates: candidateSet, voiceSelections });
  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, created_at, meta_json) VALUES (?, 'voice_narration', '', 'generated', 'owned', ?, ?)",
    assetId, nowIso(), meta,
  );

  const version = { package: { voice: { narrationAssetId: assetId }, scenes: [] } };
  const result = narrationMatchesScriptCheck(db, version, {});
  assert.equal(result.id, 'narration.matches_script');
  assert.equal(result.status, 'pass', `real DB check should pass: ${result.detail}`);
});

test('narrationMatchesScriptCheck: real DB — missing key term triggers warn via DB lookup', () => {
  const db = freshDb();
  const assetId = newId('ast');
  const candidateSet = {
    units: [{
      id: 'u9',
      text: 'Install the React framework using npm.',
      defaultSeed: 3,
      candidates: [
        // 'React' and 'npm' are NOT in the heard text → should warn
        { id: 'c9', seed: 3, heard: 'Install the framework using the command.', asrScore: 0.55 },
      ],
    }],
  };
  const voiceSelections = [{ unitId: 'u9', candidateId: 'c9' }];
  const meta = JSON.stringify({ voiceCandidates: candidateSet, voiceSelections });
  db.run(
    "INSERT INTO assets (id, kind, path, origin, usage_rights, created_at, meta_json) VALUES (?, 'voice_narration', '', 'generated', 'owned', ?, ?)",
    assetId, nowIso(), meta,
  );

  const version = { package: { voice: { narrationAssetId: assetId }, scenes: [] } };
  const result = narrationMatchesScriptCheck(db, version, {});
  assert.equal(result.status, 'warn');
  assert.ok(result.detail.includes('u9'));
  assert.ok(result.detail.includes('React') || result.detail.includes('npm'));
});
