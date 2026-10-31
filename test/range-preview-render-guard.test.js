// Co-ord review 2b: prove the guard holds during the REAL render path.
//
// F7. assertNarrationTextUnchanged — refuses BEFORE renderContent when draft text
//     changed (ElevenLabs/OpenAI) or when provider is IndicF5 (fingerprint always
//     mismatches for range subsets; no safe reuse possible).
// F8. synthesiseScenes hard guard — throws for any range render that somehow reaches
//     a cloud/paid TTS provider (belt-and-suspenders, tagged [slice1-range]).
// F9. renderEditorRangeDraft integration — zero provider fetch calls, zero Kaggle jobs,
//     correct Hinglish refusal messages verified end-to-end.
// F10. Deepgram cloud ASR — zero deepgram fetch calls for any range render.

import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpegVersion, ffmpeg } from '../src/media/ffmpeg.js';
import { paths, ensureDataDirs } from '../src/config.js';
import {
  CLOUD_TTS_ENGINES,
  assertNarrationReusable,
  assertNarrationTextUnchanged,   // ← RED: not yet exported
  renderEditorRangeDraft,
} from '../src/content/editor-range-preview.js';
import { synthesiseScenes } from '../src/media/tts.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function makeItem(db, voicePatch = {}, ideaKey = 'token-basics') {
  const settings = settingsFor(db, {
    production: { voice: { provider: 'sapi', ...voicePatch }, motion: 'none' },
    hardware: { x264Preset: 'ultrafast' },
    review: { humanOnly: false },
  });
  const idea = getIdea(ideaKey);
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const pkg = packageFromIdea(idea, settings);
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { item, version: currentVersion(db, item.id), settings, pkg };
}

function insertNarrationAsset(db, contentId, kind = 'audio_narration', filePath = '/fake/narration.wav', metaExtra = {}) {
  const id = newId('ast');
  db.run(
    `INSERT INTO assets
      (id, content_id, kind, path, sha256, origin, usage_rights, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, contentId, kind, filePath, 'abc123', 'auto', 'own', JSON.stringify(metaExtra), nowIso(),
  );
  return id;
}

/** Directly overwrite the draft's scene narration text (test-only DB surgery). */
function setDraftNarration(db, contentId, sceneIndex, text) {
  const { project } = getEditorDraft(db, contentId); // creates the draft row if missing
  const scenes = project.package.scenes.map((s, i) => (i === sceneIndex ? { ...s, narration: text } : s));
  const modified = { ...project, package: { ...project.package, scenes } };
  db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify(modified), contentId);
}

/** Create a 1-second silence WAV using FFmpeg (requires FFmpeg to be present). */
async function makeTestWav(dir) {
  const wavPath = path.join(dir, 'test-narration.wav');
  await ffmpeg([
    '-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=48000',
    '-t', '1',
    '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1',
    wavPath,
  ], { timeoutMs: 10_000 });
  return wavPath;
}

// ── F7. assertNarrationTextUnchanged export ────────────────────────────────────

test('F7: assertNarrationTextUnchanged exported from editor-range-preview.js', () => {
  // RED: not yet exported
  assert.equal(typeof assertNarrationTextUnchanged, 'function');
});

test('F7: IndicF5 always refuses via assertNarrationTextUnchanged — fingerprint covers all scenes, range subset cannot match', () => {
  // RED: guard not yet implemented
  const db = freshDb('f7-if5-unchanged');
  const { item, version, settings, pkg } = makeItem(db, { provider: 'indicf5' });
  insertNarrationAsset(db, item.id, 'voice_narration');
  // Unchanged text — but IndicF5 fingerprint is over ALL scenes; range subset always mismatches
  assert.throws(
    () => assertNarrationTextUnchanged(version.package, pkg, settings, pkg, 0, 1),
    (err) => { assert.match(err.message, /Run a full render first/); return true; },
  );
});

test('F7: IndicF5 refuses via assertNarrationTextUnchanged even when text changed', () => {
  const db = freshDb('f7-if5-changed');
  const { item, version, settings, pkg } = makeItem(db, { provider: 'indicf5' });
  insertNarrationAsset(db, item.id, 'voice_narration');
  const changedPkg = { ...pkg, scenes: pkg.scenes.map((s, i) => i === 0 ? { ...s, narration: 'Totally different narration' } : s) };
  assert.throws(
    () => assertNarrationTextUnchanged(version.package, changedPkg, settings, changedPkg, 0, 1),
    (err) => { assert.match(err.message, /Run a full render first|Script changed/); return true; },
  );
});

test('F7: ElevenLabs + changed text → Hinglish "Awaaz ka text badla" refusal', () => {
  // RED: guard not yet implemented
  const db = freshDb('f7-el-changed');
  const { item, version, settings, pkg } = makeItem(db, { provider: 'elevenlabs', elevenlabsVoiceId: 'vid', elevenlabsModel: 'eleven_multilingual_v2' });
  insertNarrationAsset(db, item.id, 'audio_narration');
  const changedPkg = { ...pkg, scenes: pkg.scenes.map((s, i) => i === 0 ? { ...s, narration: 'Bilkul alag awaaz text' } : s) };
  assert.throws(
    () => assertNarrationTextUnchanged(version.package, changedPkg, settings, changedPkg, 0, 1),
    (err) => { assert.match(err.message, /Script changed after voice was recorded/); return true; },
  );
});

test('F7: OpenAI + changed text → Hinglish "Awaaz ka text badla" refusal', () => {
  const db = freshDb('f7-oai-changed');
  const { item, version, settings, pkg } = makeItem(db, { provider: 'openai', openaiVoice: 'alloy', openaiModel: 'tts-1' });
  insertNarrationAsset(db, item.id, 'audio_narration');
  const changedPkg = { ...pkg, scenes: pkg.scenes.map((s, i) => i === 0 ? { ...s, narration: 'Different text for OpenAI test' } : s) };
  assert.throws(
    () => assertNarrationTextUnchanged(version.package, changedPkg, settings, changedPkg, 0, 1),
    (err) => { assert.match(err.message, /Script changed after voice was recorded/); return true; },
  );
});

test('F7: ElevenLabs + unchanged text + asset → assertNarrationTextUnchanged passes', () => {
  const db = freshDb('f7-el-ok');
  const { item, version, settings, pkg } = makeItem(db, { provider: 'elevenlabs' });
  insertNarrationAsset(db, item.id, 'audio_narration');
  assert.doesNotThrow(() => assertNarrationTextUnchanged(version.package, pkg, settings, pkg, 0, 1));
});

test('F7: sapi voice — assertNarrationTextUnchanged never throws (free/local)', () => {
  const db = freshDb('f7-sapi');
  const { item, version, settings, pkg } = makeItem(db); // sapi default
  assert.doesNotThrow(() => assertNarrationTextUnchanged(version.package, pkg, settings, pkg, 0, 1));
});

// ── F8. synthesiseScenes hard guard ─────────────────────────────────────────────

test('F8: synthesiseScenes throws when isRange=true + ElevenLabs (hard guard, [slice1-range])', async () => {
  // RED: isRange parameter not yet accepted
  const db = freshDb('f8-el-hard');
  const settings = settingsFor(db, { production: { voice: { provider: 'elevenlabs', elevenlabsVoiceId: 'vid', elevenlabsModel: 'el_v2' } } });
  const dir = path.join(os.tmpdir(), `test-tts-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await assert.rejects(
      () => synthesiseScenes({ scenes: [{ id: 's1', narration: 'test' }], dir, settings, db, secrets: null, contentId: 'c1', isRange: true }),
      (err) => {
        assert.match(err.message, /poora render|range preview|TTS/i, 'must mention the restriction');
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F8: synthesiseScenes throws when isRange=true + OpenAI (hard guard, [slice1-range])', async () => {
  const db = freshDb('f8-oai-hard');
  const settings = settingsFor(db, { production: { voice: { provider: 'openai', openaiVoice: 'alloy', openaiModel: 'tts-1' } } });
  const dir = path.join(os.tmpdir(), `test-tts-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await assert.rejects(
      () => synthesiseScenes({ scenes: [{ id: 's1', narration: 'test' }], dir, settings, db, secrets: null, contentId: 'c1', isRange: true }),
      (err) => { assert.match(err.message, /poora render|range preview|TTS/i); return true; },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F8: synthesiseScenes throws when isRange=true + IndicF5 (hard guard, [slice1-range])', async () => {
  const db = freshDb('f8-if5-hard');
  const settings = settingsFor(db, { production: { voice: { provider: 'indicf5' } } });
  const dir = path.join(os.tmpdir(), `test-tts-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await assert.rejects(
      () => synthesiseScenes({ scenes: [{ id: 's1', narration: 'test' }], dir, settings, db, secrets: null, contentId: 'c1', isRange: true }),
      (err) => { assert.match(err.message, /poora render|range preview|TTS/i); return true; },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F8: synthesiseScenes does NOT throw for sapi when isRange=true (free local engine)', async () => {
  // sapi is free/local — hard guard must not block it
  const db = freshDb('f8-sapi-ok');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi', sapiVoice: 'default' } } });
  const dir = path.join(os.tmpdir(), `test-tts-${newId('t')}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    // sapi call may fail (no Windows SAPI in CI), but the failure must NOT be the cloud guard
    await synthesiseScenes({ scenes: [{ id: 's1', narration: 'test' }], dir, settings, db, secrets: null, contentId: 'c1', isRange: true })
      .catch((err) => {
        assert.doesNotMatch(err.message, /poora render|range preview|TTS.*paid/i, 'sapi must not be blocked by cloud guard');
      });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── F9. renderEditorRangeDraft integration ────────────────────────────────────

test('F9: ElevenLabs + asset + changed draft text → refused "Awaaz ka text" + zero ElevenLabs fetch calls', async () => {
  // RED: assertNarrationTextUnchanged not yet called in renderEditorRangeDraft
  let elCalls = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (url, ...args) => {
    if (String(url).includes('elevenlabs.io')) elCalls++;
    return orig ? orig(url, ...args) : Promise.reject(new Error('no fetch'));
  };
  try {
    const db = freshDb('f9-el-changed');
    const { item, version, settings } = makeItem(db, { provider: 'elevenlabs', elevenlabsVoiceId: 'vid', elevenlabsModel: 'eleven_multilingual_v2' });
    insertNarrationAsset(db, item.id, 'audio_narration');
    // Change the draft narration text for scene 0
    setDraftNarration(db, item.id, 0, 'Alag text — awaaz ke saath match nahi karta');

    await assert.rejects(
      () => renderEditorRangeDraft({ db, contentId: item.id, versionId: version.id, sceneFrom: 0, sceneTo: 1, secrets: null, settings }),
      (err) => { assert.match(err.message, /Script changed after voice was recorded/); return true; },
    );
    assert.equal(elCalls, 0, 'ElevenLabs fetch must not be called when refusing');
  } finally {
    globalThis.fetch = orig;
  }
});

test('F9: IndicF5 + voice_narration asset + unchanged text → refused before Kaggle job', async () => {
  // RED: assertNarrationTextUnchanged not yet called in renderEditorRangeDraft
  const db = freshDb('f9-if5-ok');
  const { item, version, settings } = makeItem(db, { provider: 'indicf5' });
  insertNarrationAsset(db, item.id, 'voice_narration');
  // Text is unchanged — but IndicF5 range preview always refused

  await assert.rejects(
    () => renderEditorRangeDraft({ db, contentId: item.id, versionId: version.id, sceneFrom: 0, sceneTo: 1, secrets: null, settings }),
    (err) => { assert.match(err.message, /Run a full render first/); return true; },
  );
  const kaggleJobs = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE '%voice%'").n;
  assert.equal(kaggleJobs, 0, 'Kaggle/voice job must NOT be enqueued');
});

test('F9: IndicF5 + asset + changed text → refused + zero Kaggle jobs', async () => {
  const db = freshDb('f9-if5-changed');
  const { item, version, settings } = makeItem(db, { provider: 'indicf5' });
  insertNarrationAsset(db, item.id, 'voice_narration');
  setDraftNarration(db, item.id, 0, 'Badla hua text');

  await assert.rejects(
    () => renderEditorRangeDraft({ db, contentId: item.id, versionId: version.id, sceneFrom: 0, sceneTo: 1, secrets: null, settings }),
    (err) => { assert.match(err.message, /Run a full render first|Script changed/); return true; },
  );
  const kaggleJobs = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE '%voice%'").n;
  assert.equal(kaggleJobs, 0, 'Kaggle/voice job must NOT be enqueued');
});

// ── F10. Deepgram cloud ASR — zero calls ─────────────────────────────────────────

test('F10: Deepgram cloud ASR — zero deepgram.com fetch calls during any range render', async () => {
  // rangeSettings() switches timing.method = deepgram → estimated_from_word_count.
  // Intercept fetch to prove no deepgram call escapes.
  let deepgramCalls = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (url, ...args) => {
    if (String(url).includes('deepgram.com')) deepgramCalls++;
    return orig ? orig(url, ...args) : Promise.reject(new Error('no fetch'));
  };
  try {
    const db = freshDb('f10-dg');
    const settings = settingsFor(db, {
      production: {
        voice: { provider: 'sapi' },
        motion: 'none',
        timing: { method: 'deepgram' }, // rangeSettings must switch this to estimated
      },
      hardware: { x264Preset: 'ultrafast' },
      review: { humanOnly: false },
    });
    const idea = getIdea('counter-arguments');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
    const versionId = currentVersion(db, item.id).id;

    // Render may succeed or fail downstream — we only care about zero deepgram calls
    await renderEditorRangeDraft({
      db, contentId: item.id, versionId, sceneFrom: 0, sceneTo: 1, secrets: null, settings,
    }).catch(() => {});

    assert.equal(deepgramCalls, 0, 'Deepgram cloud ASR must never be called during a range render');
  } finally {
    globalThis.fetch = orig;
  }
});

// ── F9 integration (FFmpeg): ElevenLabs + asset + unchanged text → render proceeds, 0 calls ────

test('F9 (FFmpeg): ElevenLabs + audio_narration asset + unchanged text → zero ElevenLabs calls, render completes',
  { skip: !ffmpegVersion() ? 'FFmpeg not installed' : false, timeout: 120_000 },
  async () => {
    ensureDataDirs();
    let elCalls = 0;
    const orig = globalThis.fetch;
    globalThis.fetch = (url, ...args) => {
      if (String(url).includes('elevenlabs.io') || String(url).includes('openai.com')) elCalls++;
      return orig ? orig(url, ...args) : Promise.reject(new Error('no fetch'));
    };
    try {
      const db = freshDb('f9-el-ffmpeg');
      const settings = settingsFor(db, {
        production: {
          voice: { provider: 'elevenlabs', elevenlabsVoiceId: 'vid', elevenlabsModel: 'eleven_multilingual_v2' },
          motion: 'none',
          // Use 'deepgram' here (valid schema value); rangeSettings() converts it to
          // 'estimated_from_word_count' internally before renderContent so no deepgram call.
          timing: { method: 'deepgram' },
        },
        hardware: { x264Preset: 'ultrafast' },
        review: { humanOnly: false },
      });
      const idea = getIdea('token-basics');
      const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
      addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
      const versionId = currentVersion(db, item.id).id;

      // Create a real silence WAV for the narration asset
      const tmpDir = path.join(os.tmpdir(), `el-narr-${newId('t')}`);
      fs.mkdirSync(tmpDir, { recursive: true });
      const wavPath = await makeTestWav(tmpDir);

      insertNarrationAsset(db, item.id, 'audio_narration', wavPath);

      // Draft is unchanged — text matches version
      const result = await renderEditorRangeDraft({
        db, contentId: item.id, versionId, sceneFrom: 0, sceneTo: 1, secrets: null, settings,
      });

      assert.equal(elCalls, 0, 'ElevenLabs API must not be called — narration was reused');
      assert.equal(result.kind, 'draft-range-render', 'render must succeed with reused narration');
    } finally {
      globalThis.fetch = orig;
    }
  });
