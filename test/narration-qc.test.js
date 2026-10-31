// Tests for src/qc/narration.js
// TDD: these tests were written BEFORE the implementation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { skel, skelRatio, narrationMatchesScriptCheck, normalizeNumbers } from '../src/qc/narration.js';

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

test('narrationMatchesScriptCheck: u14 wrong take — warns and detail contains chala ke and SVC', () => {
  // u14 scenario: pure Devanagari script, wrong take (लाकर instead of चला, ASVC instead of SVC)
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
  assert.ok(result.detail.includes('चला'), `detail must contain original script word 'चला': ${result.detail}`);
  assert.ok(result.detail.includes('SVC'), `detail must contain 'SVC': ${result.detail}`);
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

// ── normalizeNumbers() ────────────────────────────────────────────────────────

test('normalizeNumbers: standalone Hindi number words → digits', () => {
  assert.equal(normalizeNumbers('उनतीस'), '29');
  assert.equal(normalizeNumbers('तीन'), '3');
  assert.equal(normalizeNumbers('दो'), '2');
  assert.equal(normalizeNumbers('पाँच'), '5');
});

test('normalizeNumbers: compound पाँच हज़ार → 5000', () => {
  const result = normalizeNumbers('ज़्यादा से ज़्यादा पाँच हज़ार लोग');
  assert.ok(result.includes('5000'), `expected 5000 in: ${result}`);
  assert.ok(!result.includes('हज़ार'), `hazar should be consumed in: ${result}`);
});

test('normalizeNumbers: version string — टू पॉइंट वन पॉइंट थ्री वन थ्री', () => {
  const result = normalizeNumbers('वर्ज़न टू पॉइंट वन पॉइंट थ्री वन थ्री');
  assert.ok(result.includes('2.1.313'), `expected 2.1.313 in: ${result}`);
});

test('normalizeNumbers: उनतीस अक्टूबर → 29 अक्टूबर (non-number words unaffected)', () => {
  const result = normalizeNumbers('उनतीस अक्टूबर को कर्सर में');
  assert.ok(result.includes('29'), `got: ${result}`);
  assert.ok(result.includes('अक्टूबर'), `अक्टूबर must survive: ${result}`);
});

// ── Redesigned check: number normalisation + word alignment ───────────────────

test('narrationMatchesScriptCheck: उनतीस in script / 29 in heard → pass (number normalisation)', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u00',
        text: 'कर्सर में उनतीस अक्टूबर को किसी की चाबी लगी।',
        defaultSeed: 7,
        candidates: [{ id: 'c1', seed: 7, heard: 'कर्सर में 29 अक्टूबर को किसी की चाबी लगी।', asrScore: 0.9 }],
      }],
    },
    voiceSelections: [{ unitId: 'u00', candidateId: 'c1' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass', `number normalisation should silence this: ${result.detail}`);
});

test('narrationMatchesScriptCheck: Devanagari abbreviation एस वी सी matching Latin SVC → pass', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'ua',
        text: 'एक कमांड चला के देखो कि एस वी सी टेलीमेट्री है।',
        defaultSeed: 1,
        candidates: [{ id: 'ca', seed: 1, heard: 'एक कमांड चला के देखो कि SVC टेलिमेट्री है।', asrScore: 0.93 }],
      }],
    },
    voiceSelections: [{ unitId: 'ua', candidateId: 'ca' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass', `correct SVC should pass: ${result.detail}`);
});

test('narrationMatchesScriptCheck: ASVC must NOT count as SVC — warns with SVC in detail', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'ub',
        text: 'एक कमांड चला के देखो कि एस वी सी टेलीमेट्री है।',
        defaultSeed: 1,
        candidates: [{ id: 'cb', seed: 1, heard: 'एक कमांड लाकर देखो कि ASVC टेलिमेट्री है।', asrScore: 0.67 }],
      }],
    },
    voiceSelections: [{ unitId: 'ub', candidateId: 'cb' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'warn', `ASVC ≠ SVC must warn: ${result.detail}`);
  assert.ok(result.detail.includes('ub'), `must mention unit ub: ${result.detail}`);
  assert.ok(result.detail.includes('SVC'), `must mention SVC: ${result.detail}`);
});

test('narrationMatchesScriptCheck: pronunciation variant ज़्यादातर/जातर → pass (word-level ratio)', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u11b',
        text: 'अटैकर के कोड में गलती थी इसलिए ज़्यादातर विंडोज़ और मैक पे वो अंदर नहीं।',
        defaultSeed: 11,
        candidates: [{ id: 'c11b', seed: 11, heard: 'अटेकर के कोड में गलती थी इसलिए जातर विंडोस और मैक पे वो अंदर नहीं।', asrScore: 0.94 }],
      }],
    },
    voiceSelections: [{ unitId: 'u11b', candidateId: 'c11b' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass', `pronunciation variant should pass: ${result.detail}`);
});

test('narrationMatchesScriptCheck: display shows original script and heard words, not romanised', () => {
  // Script has 'लैपटॉप' (laptop), heard has 'डक्टो' (different word).
  // The message must contain original Devanagari, NOT a romanised form like 'laipataopa'.
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'udisplay',
        text: 'अपना लैपटॉप खोलो।',
        defaultSeed: 1,
        candidates: [{ id: 'cd', seed: 1, heard: 'अपना डक्टो खोलो।', asrScore: 0.5 }],
      }],
    },
    voiceSelections: [{ unitId: 'udisplay', candidateId: 'cd' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'warn');
  assert.ok(result.detail.includes('लैपटॉप'), `detail must contain original script word 'लैपटॉप': ${result.detail}`);
  assert.ok(result.detail.includes('डक्टो'),  `detail must contain original heard word 'डक्टो': ${result.detail}`);
  assert.ok(!result.detail.includes('laipata'), `detail must NOT contain romanised form 'laipata': ${result.detail}`);
});

test('narrationMatchesScriptCheck: display shows "not heard" when no substitute word was said', () => {
  // Heard is shorter — last content word simply missing, no replacement spoken.
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'unothrd',
        text: 'सिस्टम बंद करो।',
        defaultSeed: 1,
        candidates: [{ id: 'cnh', seed: 1, heard: 'सिस्टम', asrScore: 0.5 }],
      }],
    },
    voiceSelections: [{ unitId: 'unothrd', candidateId: 'cnh' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'warn');
  assert.ok(result.detail.includes('not heard'), `detail must say 'not heard': ${result.detail}`);
  assert.ok(!result.detail.includes("heard '?'"), `detail must NOT contain '?': ${result.detail}`);
});

test('narrationMatchesScriptCheck: Devanagari/Latin script variant (ऑफ़िशियल/official) → pass', () => {
  const assetMeta = {
    voiceCandidates: {
      units: [{
        id: 'u15',
        text: 'कर्सर की ऑफ़िशियल क्लीनअप स्क्रिप्ट चलाओ।',
        defaultSeed: 3,
        candidates: [{ id: 'c15', seed: 3, heard: 'कर्सर की official cleanup script चलाओ।', asrScore: 0.57 }],
      }],
    },
    voiceSelections: [{ unitId: 'u15', candidateId: 'c15' }],
  };
  const result = narrationMatchesScriptCheck(makeDb(assetMeta), makeVersion('ast_narr_1'), makeRender());
  assert.equal(result.status, 'pass', `Devanagari/Latin transliteration pair should pass: ${result.detail}`);
});
