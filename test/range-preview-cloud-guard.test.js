// Co-ord review 2: no cloud TTS/ASR ever paid for a range preview.
// Tests written first (TDD):
//   F5. CLOUD_TTS_ENGINES guard — paid/cloud voices refused if no narration asset present;
//        ElevenLabs fetch intercepted to confirm zero calls; IndicF5 Kaggle never enqueued.
//   F6. Caption timing note shown in result when timing is estimated (deepgram setting, no saved transcript).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { paths, ensureDataDirs } from '../src/config.js';
import {
  CLOUD_TTS_ENGINES,         // ← RED: not yet exported
  assertNarrationReusable,   // ← RED: not yet exported
  computeCaptionTimingNote,  // ← RED: not yet exported
  renderEditorRangeDraft,
} from '../src/content/editor-range-preview.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function makeItem(db, voicePatch = {}) {
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi', ...voicePatch } } });
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  return { item, version: currentVersion(db, item.id), settings };
}

function insertNarrationAsset(db, contentId, kind = 'audio_narration', metaExtra = {}) {
  const id = newId('ast');
  db.run(
    `INSERT INTO assets
      (id, content_id, kind, path, sha256, origin, usage_rights, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, contentId, kind, '/fake/narration.wav', 'abc123', 'auto', 'own', JSON.stringify(metaExtra), nowIso(),
  );
  return id;
}

// ── F5. CLOUD_TTS_ENGINES export ──────────────────────────────────────────────

test('F5: CLOUD_TTS_ENGINES exported from editor-range-preview.js', () => {
  // Fails RED until CLOUD_TTS_ENGINES is exported
  assert.ok(CLOUD_TTS_ENGINES instanceof Set, 'CLOUD_TTS_ENGINES must be a Set');
  assert.ok(CLOUD_TTS_ENGINES.has('elevenlabs'), 'must contain elevenlabs');
  assert.ok(CLOUD_TTS_ENGINES.has('openai'), 'must contain openai');
  assert.ok(CLOUD_TTS_ENGINES.has('indicf5'), 'must contain indicf5');
  assert.ok(!CLOUD_TTS_ENGINES.has('sapi'), 'must not contain sapi');
  assert.ok(!CLOUD_TTS_ENGINES.has('kokoro'), 'must not contain kokoro');
});

// ── F5. assertNarrationReusable guard ─────────────────────────────────────────

test('F5: assertNarrationReusable is exported from editor-range-preview.js', () => {
  // Fails RED until assertNarrationReusable is exported
  assert.equal(typeof assertNarrationReusable, 'function', 'assertNarrationReusable must be exported');
});

test('F5: ElevenLabs voice + no narration asset → Hinglish refusal before any TTS call', async () => {
  // Fails RED: guard not yet implemented
  let elevenlabsCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (url, ...args) => {
    if (String(url).includes('elevenlabs.io')) elevenlabsCalls++;
    return origFetch ? origFetch(url, ...args) : Promise.reject(new Error('no fetch'));
  };
  try {
    const db = freshDb('f5-el');
    const { item, version } = makeItem(db);
    const settings = settingsFor(db, {
      production: { voice: { provider: 'elevenlabs', elevenlabsVoiceId: 'vid', elevenlabsModel: 'eleven_multilingual_v2' } },
    });

    // No audio_narration asset — guard must refuse
    await assert.rejects(
      () => renderEditorRangeDraft({ db, contentId: item.id, versionId: version.id, sceneFrom: 0, sceneTo: 1, secrets: null, settings }),
      (err) => {
        assert.match(err.message, /Run a full render first/, 'must include Hinglish message');
        return true;
      },
    );
    assert.equal(elevenlabsCalls, 0, 'ElevenLabs API must never be called when refusing');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F5: IndicF5 voice + no narration asset → Hinglish refusal with no Kaggle job enqueued', async () => {
  // Fails RED: guard not yet implemented
  const db = freshDb('f5-if5');
  const { item, version } = makeItem(db);
  const settings = settingsFor(db, {
    production: { voice: { provider: 'indicf5' } },
  });

  // No voice_narration asset — guard must refuse
  await assert.rejects(
    () => renderEditorRangeDraft({ db, contentId: item.id, versionId: version.id, sceneFrom: 0, sceneTo: 1, secrets: null, settings }),
    (err) => {
      assert.match(err.message, /Run a full render first/, 'must include Hinglish message');
      return true;
    },
  );
  // No Kaggle (voice_run) job must have been enqueued
  const kaggleJobs = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE '%voice%'").n;
  assert.equal(kaggleJobs, 0, 'No Kaggle/voice job must be enqueued when refusing');
});

test('F5: sapi voice (free, local) with no narration asset → guard passes (no refusal)', () => {
  // sapi is free and local — should never be refused by the paid-voice guard
  const db = freshDb('f5-sapi');
  const { item, version, settings } = makeItem(db); // sapi by default
  // No narration asset — fine for sapi
  assert.doesNotThrow(() => assertNarrationReusable(db, item.id, settings, version.package));
});

test('F5: ElevenLabs voice with existing audio_narration asset → guard passes', () => {
  // Fails RED until assertNarrationReusable is implemented
  const db = freshDb('f5-el-ok');
  const { item, version } = makeItem(db);
  const settings = settingsFor(db, { production: { voice: { provider: 'elevenlabs' } } });
  insertNarrationAsset(db, item.id, 'audio_narration');
  assert.doesNotThrow(() => assertNarrationReusable(db, item.id, settings, version.package));
});

test('F5: IndicF5 voice with existing voice_narration asset → guard passes', () => {
  // Fails RED until assertNarrationReusable checks voice_narration kind too
  const db = freshDb('f5-if5-ok');
  const { item, version } = makeItem(db);
  const settings = settingsFor(db, { production: { voice: { provider: 'indicf5' } } });
  insertNarrationAsset(db, item.id, 'voice_narration');
  assert.doesNotThrow(() => assertNarrationReusable(db, item.id, settings, version.package));
});

// ── F6. computeCaptionTimingNote ──────────────────────────────────────────────

test('F6: computeCaptionTimingNote exported from editor-range-preview.js', () => {
  // Fails RED until computeCaptionTimingNote is exported
  assert.equal(typeof computeCaptionTimingNote, 'function');
});

test('F6: returns note when timing=deepgram and no stored transcript', () => {
  // Fails RED until computeCaptionTimingNote is implemented
  const settings = { production: { timing: { method: 'deepgram' } } };
  const narrationAsset = null; // no stored transcript
  const note = computeCaptionTimingNote(settings, narrationAsset);
  assert.equal(note, 'Caption timing is approximate — the full render will have exact timing');
});

test('F6: returns null when timing=deepgram but stored transcript exists', () => {
  const settings = { production: { timing: { method: 'deepgram' } } };
  const narrationAsset = { meta_json: JSON.stringify({ transcript: { words: [{ word: 'hello', start: 0, end: 0.4 }] } }) };
  const note = computeCaptionTimingNote(settings, narrationAsset);
  assert.equal(note, null, 'stored transcript means timing is exact — no note needed');
});

test('F6: returns null when timing is not deepgram', () => {
  for (const method of ['whisper', 'estimated_from_word_count', 'whisper_aligned']) {
    const settings = { production: { timing: { method } } };
    assert.equal(computeCaptionTimingNote(settings, null), null, `method=${method} must return null`);
  }
});

test('F6: returns null when no timing set in settings', () => {
  const settings = { production: {} };
  assert.equal(computeCaptionTimingNote(settings, null), null);
  assert.equal(computeCaptionTimingNote({}, null), null);
});

// ── F6. integration: renderEditorRangeDraft result includes captionNote ───────

test('F6: range render result includes captionNote when deepgram timing and no stored transcript',
  { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 180_000 },
  async () => {
    ensureDataDirs();
    const db = freshDb('f6-cap');
    const settings = settingsFor(db, {
      production: {
        voice: { provider: 'sapi' },
        motion: 'none',
        timing: { method: 'deepgram' },
      },
      hardware: { x264Preset: 'ultrafast' },
      review: { humanOnly: false },
    });
    const idea = getIdea('counter-arguments');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    const pkg = packageFromIdea(idea, settings);
    addVersion(db, item.id, pkg, { createdBy: 'test' });
    const versionId = currentVersion(db, item.id).id;

    const result = await renderEditorRangeDraft({
      db, contentId: item.id, versionId,
      sceneFrom: 0, sceneTo: 1,
      secrets: null, settings,
    });

    assert.equal(result.kind, 'draft-range-render');
    assert.equal(
      result.captionNote,
      'Caption timing is approximate — the full render will have exact timing',
      'captionNote must be present when deepgram timing is approximate',
    );
  });
