// Integration test: importVoiceCandidates respects production.voice.smartPick.
// 29 Oct 2026: when smartPick is ON, the returned candidateSet uses pickTake's choice
// as defaultSeed; when OFF behaviour is byte-identical to today.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { newId, nowIso, sha256 } from '../src/core/util.js';
import { pcmWavHeader, importVoiceCandidates, unitTextFingerprint, INDICF5_WEIGHTS_SHA256 } from '../src/content/voice-candidates.js';

// ── helpers copied from voice-candidates.test.js ──────────────────────────
function wav(value = 1000, seconds = 0.2) {
  const pcm = Buffer.alloc(Math.round(seconds * 48000) * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE((i / 2) % 120 < 60 ? value : -value, i);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}
const inspect = async file => ({ streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }], format: { duration: String(0.2) } });

// Build a manifest where defaultSeed=7 for all units, candidates=[7,21].
// Seed 7 is at index 0, seed 21 at index 1.
// When manualSeeds is provided, the first unit gets that manualSeed.
function manifestFor(run, { manualSeeds = {} } = {}) {
  const outputs = {};
  const units = run.units.map(unit => {
    const base = {
      ...unit,
      textFingerprint: unitTextFingerprint(unit),
      defaultSeed: 7,
    };
    if (manualSeeds[unit.id] !== undefined) base.manualSeed = manualSeeds[unit.id];
    return { ...base, candidates: [7, 21].map((seed, index) => {
      const file = `candidate_${unit.id}_${index + 1}.wav`;
      const audio = wav(index ? 2000 : 1000);
      outputs[file] = audio;
      const words = unit.text.split(/\s+/);
      return {
        file, seed,
        sha256: sha256(audio),
        bytes: audio.length,
        seconds: 0.2,
        words: words.map((text, i) => ({ text, start: i * 0.2 / words.length, end: (i + 1) * 0.2 / words.length })),
        model: 'AI4Bharat/IndicF5',
        weightsSha256: INDICF5_WEIGHTS_SHA256,
        asrScore: seed === 7 ? 0.85 : 0.88,  // seed 21 has a higher score
        heard: 'diagnostic only',
        needsReview: true,
      };
    }) };
  });
  const manifest = { schemaVersion: 1, runId: run.id, rules: 'indicf5-tightened-v1', units };
  outputs['voice_candidates.json'] = Buffer.from(JSON.stringify(manifest));
  return { manifest, outputs };
}

async function fixture(db, smartPick, { manualSeeds = {} } = {}) {
  settingsFor(db, { review: { humanOnly: false }, production: { voice: { smartPick } } });
  const item = createContentItem(db, { title: 'Smart pick test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
  pkg.presenter = { mode: 'none' }; pkg.voice = { engine: 'indicf5' }; pkg.disclosures.syntheticVoice = true;
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const run = { id: newId('vcr'), content_id: item.id, version_id: version.id, units: segmentUnits(pkg.scenes) };
  const { outputs } = manifestFor(run, { manualSeeds });
  const dir = path.join(paths.tmp, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const files = Object.keys(outputs).map(name => ({ name, url: `https://storage.googleapis.com/fixture/${name}` }));
  const kaggle = {
    download: async (url, dest, max) => {
      const name = url.split('/').at(-1);
      fs.writeFileSync(dest, outputs[name]);
    },
  };

  // fullPausesDetect mock: candidates are iterated in manifest order (seed 7 then seed 21
  // per unit). Even call index = seed 7 (count=5, excess for any text), odd = seed 21
  // (count=0). Viterbi always picks seed 21 because ownCost(seed7) > ownCost(seed21)
  // regardless of the text's comma count.
  let callIndex = 0;
  const fullPausesDetect = async (_file) => {
    const isSeed7 = callIndex % 2 === 0;
    callIndex++;
    return isSeed7
      ? { count: 5, longest: 0.65, totalPauseS: 0.5, pauses: [] }
      : { count: 0, longest: 0,    totalPauseS: 0,   pauses: [] };
  };

  const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect, fullPausesDetect });
  return { candidateSet, run };
}

// ── tests ──────────────────────────────────────────────────────────────────

test('importVoiceCandidates: smartPick OFF → defaultSeed unchanged from kernel (seed 7)', async () => {
  const db = freshDb();
  try {
    const { candidateSet } = await fixture(db, false);
    // All units should still use defaultSeed=7 (kernel's choice)
    const changedUnits = candidateSet.units.filter(u => u.defaultSeed !== 7);
    assert.equal(changedUnits.length, 0, 'smartPick OFF: no unit should change its defaultSeed');
  } finally {
    db.close();
  }
});

test('importVoiceCandidates: smartPick ON → defaultSeed updated to Viterbi result (seed 21)', async () => {
  const db = freshDb();
  try {
    const { candidateSet } = await fixture(db, true);
    // Viterbi should pick seed 21 (seed 7 has 5 excess pauses; seed 21 has 0)
    const unchanged = candidateSet.units.filter(u => u.defaultSeed !== 21);
    assert.equal(unchanged.length, 0,
      `smartPick ON: all units should switch to seed 21 (fewer pauses via Viterbi); unchanged: ${unchanged.map(u => `${u.id}→${u.defaultSeed}`).join(', ')}`);
  } finally {
    db.close();
  }
});

test('importVoiceCandidates: smartPick ON + OFF produce identical manifests except defaultSeed', async () => {
  const dbOn = freshDb();
  const dbOff = freshDb();
  try {
    const { candidateSet: on } = await fixture(dbOn, true);
    const { candidateSet: off } = await fixture(dbOff, false);
    // Same unit ids, same candidate arrays; only defaultSeed differs
    assert.deepEqual(on.units.map(u => u.id), off.units.map(u => u.id));
    assert.deepEqual(on.units.map(u => u.candidates.map(c => c.seed)),
                     off.units.map(u => u.candidates.map(c => c.seed)));
    // defaultSeed should differ for at least one unit
    const diffs = on.units.filter((u, i) => u.defaultSeed !== off.units[i].defaultSeed);
    assert.ok(diffs.length > 0, 'smartPick ON should change at least one defaultSeed');
  } finally {
    dbOn.close(); dbOff.close();
  }
});

// ── Bug #1: manualSeed in manifest preserves kernel's choice when smartPick is ON ──
// When a unit in the manifest has manualSeed set, importVoiceCandidates must NOT
// override its defaultSeed with Viterbi's result — even when smartPick=ON.

test('importVoiceCandidates: smartPick ON + unit with manualSeed keeps the manual seed (7)', async () => {
  // We set manualSeed=7 on the FIRST unit in the manifest. The mock fullPausesDetect
  // returns 5 excess pauses for seed 7 and 0 for seed 21 — so Viterbi would normally
  // pick seed 21. But because manualSeed=7 is set, pickNarration uses the manual seed
  // for that unit and defaultSeed must remain 7.
  const db = freshDb();
  try {
    const run = (() => {
      // Get unit ids the same way fixture() does, before importing
      const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
      pkg.presenter = { mode: 'none' }; pkg.voice = { engine: 'indicf5' };
      const units = segmentUnits(pkg.scenes);
      return units;
    })();
    // Mark the first unit with manualSeed=7
    const firstId = run[0]?.id;
    assert.ok(firstId, 'fixture must have at least one unit');
    const manualSeeds = { [firstId]: 7 };

    const { candidateSet } = await fixture(db, true, { manualSeeds });

    const manualUnit = candidateSet.units.find(u => u.id === firstId);
    assert.ok(manualUnit, 'first unit must be in candidateSet');
    assert.equal(manualUnit.defaultSeed, 7,
      `unit ${firstId} has manualSeed=7 in manifest — smartPick must not override it ` +
      `(got defaultSeed=${manualUnit.defaultSeed})`);
  } finally {
    db.close();
  }
});
