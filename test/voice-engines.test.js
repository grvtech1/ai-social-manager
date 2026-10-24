// H1: voice-engines.js and ttsWordsForRender (render.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';

// ── voiceFor ──────────────────────────────────────────────────────────────────

test('voiceFor: returns base voice when pkg has no voice field', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'kokoro', kokoroVoice: 'af_heart', elevenlabsVoiceId: 'abc' };
  const settings = { production: { voice: base } };
  const result = voiceFor(settings, {});
  assert.deepEqual(result, base);
});

test('voiceFor: returns base voice when pkg is null', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'kokoro', kokoroVoice: 'af_heart' };
  const settings = { production: { voice: base } };
  const result = voiceFor(settings, null);
  assert.deepEqual(result, base);
});

test('voiceFor: per-video engine overrides Setup provider', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'kokoro', kokoroVoice: 'af_heart', elevenlabsVoiceId: 'setup-id', elevenlabsModel: 'setup-model' };
  const settings = { production: { voice: base } };
  const pkg = { voice: { engine: 'elevenlabs' } };
  const result = voiceFor(settings, pkg);
  assert.equal(result.provider, 'elevenlabs');
  // Other fields from base are preserved
  assert.equal(result.kokoroVoice, 'af_heart');
});

test('voiceFor: per-video elevenlabsVoiceId overrides Setup voice ID', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'elevenlabs', elevenlabsVoiceId: 'setup-id', elevenlabsModel: 'setup-model' };
  const settings = { production: { voice: base } };
  const pkg = { voice: { engine: 'elevenlabs', elevenlabsVoiceId: 'video-id' } };
  const result = voiceFor(settings, pkg);
  assert.equal(result.provider, 'elevenlabs');
  assert.equal(result.elevenlabsVoiceId, 'video-id');
  assert.equal(result.elevenlabsModel, 'setup-model');
});

test('voiceFor: per-video elevenlabsModel overrides Setup model', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'elevenlabs', elevenlabsVoiceId: 'id', elevenlabsModel: 'setup-model' };
  const settings = { production: { voice: base } };
  const pkg = { voice: { engine: 'elevenlabs', elevenlabsModel: 'video-model' } };
  const result = voiceFor(settings, pkg);
  assert.equal(result.elevenlabsModel, 'video-model');
  assert.equal(result.elevenlabsVoiceId, 'id');
});

test('voiceFor: never mutates the base voice object', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = Object.freeze({ provider: 'kokoro', kokoroVoice: 'af_heart', elevenlabsVoiceId: 'old' });
  const settings = { production: { voice: base } };
  const pkg = { voice: { engine: 'elevenlabs', elevenlabsVoiceId: 'new-id' } };
  // Should not throw even though base is frozen
  const result = voiceFor(settings, pkg);
  assert.equal(result.elevenlabsVoiceId, 'new-id');
  assert.equal(base.elevenlabsVoiceId, 'old');
});

test('voiceFor: indicf5 engine is applied as provider', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'kokoro', kokoroVoice: 'af_heart' };
  const settings = { production: { voice: base } };
  const pkg = { voice: { engine: 'indicf5' } };
  const result = voiceFor(settings, pkg);
  assert.equal(result.provider, 'indicf5');
  // Should return new object (not same reference as base)
  assert.notEqual(result, base);
});

// ── VOICE_ENGINES ─────────────────────────────────────────────────────────────

test('VOICE_ENGINES has elevenlabs, indicf5, kokoro', async () => {
  const { VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  assert.ok('elevenlabs' in VOICE_ENGINES);
  assert.ok('indicf5' in VOICE_ENGINES);
  assert.ok('kokoro' in VOICE_ENGINES);
});

test('VOICE_ENGINES.elevenlabs has required shape', async () => {
  const { VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  const e = VOICE_ENGINES.elevenlabs;
  assert.equal(e.id, 'elevenlabs');
  assert.ok(typeof e.label === 'string' && e.label.length > 0);
  assert.equal(e.ownVoice, true);
  assert.ok(typeof e.timeEstimateMinutes === 'number');
});

test('VOICE_ENGINES.indicf5 has ownVoice=true and timeEstimate>0', async () => {
  const { VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  const e = VOICE_ENGINES.indicf5;
  assert.equal(e.ownVoice, true);
  assert.ok(e.timeEstimateMinutes > 0);
});

test('VOICE_ENGINES.kokoro has ownVoice=false', async () => {
  const { VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  assert.equal(VOICE_ENGINES.kokoro.ownVoice, false);
});

// ── engineStatus ──────────────────────────────────────────────────────────────

function makeSecrets({ hasKey = false, hasKaggle = false } = {}) {
  return {
    has(name) {
      if (name === 'elevenlabs_api_key') return hasKey;
      if (name === 'kaggle_api_token') return hasKaggle;
      return false;
    },
  };
}

function makeSettings({ voiceId = '' } = {}) {
  return {
    production: {
      voice: { provider: 'kokoro', elevenlabsVoiceId: voiceId, kokoroVoice: 'af_heart' },
    },
  };
}

test('engineStatus: elevenlabs ready when key and voiceId present', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets({ hasKey: true });
  const settings = makeSettings({ voiceId: 'abc123' });
  const result = engineStatus('elevenlabs', { settings, secrets });
  assert.equal(result.ready, true);
  assert.deepEqual(result.missing, []);
});

test('engineStatus: elevenlabs missing key', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets({ hasKey: false });
  const settings = makeSettings({ voiceId: 'abc123' });
  const result = engineStatus('elevenlabs', { settings, secrets });
  assert.equal(result.ready, false);
  assert.ok(result.missing.length >= 1);
  assert.ok(result.missing.some((m) => /ElevenLabs.*key|key.*ElevenLabs/i.test(m)));
});

test('engineStatus: elevenlabs missing voiceId', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets({ hasKey: true });
  const settings = makeSettings({ voiceId: '' });
  const result = engineStatus('elevenlabs', { settings, secrets });
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => /voice.*ID|ID.*voice/i.test(m)));
});

test('engineStatus: elevenlabs voiceId from pkg.voice overrides missing Setup voiceId', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets({ hasKey: true });
  const settings = makeSettings({ voiceId: '' }); // No voiceId in Setup
  const pkg = { voice: { engine: 'elevenlabs', elevenlabsVoiceId: 'pkg-id' } };
  const result = engineStatus('elevenlabs', { settings, secrets, pkg });
  assert.equal(result.ready, true);
});

test('engineStatus: indicf5 missing kaggle token', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets({ hasKaggle: false });
  const settings = makeSettings();
  const result = engineStatus('indicf5', { settings, secrets });
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => /kaggle/i.test(m)));
});

test('engineStatus: indicf5 ready when kaggle token present', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets({ hasKaggle: true });
  const settings = makeSettings();
  const result = engineStatus('indicf5', { settings, secrets });
  // indicf5 only checks kaggle token in our minimal impl
  assert.equal(result.ready, true);
});

test('engineStatus: kokoro always ready (no external deps)', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = makeSecrets();
  const settings = makeSettings();
  const result = engineStatus('kokoro', { settings, secrets });
  assert.equal(result.ready, true);
  assert.deepEqual(result.missing, []);
});

test('engineStatus: unknown engine is not ready with descriptive message', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const result = engineStatus('unknown_engine', { settings: makeSettings(), secrets: makeSecrets() });
  assert.equal(result.ready, false);
  assert.ok(result.missing.length > 0);
});

// ── estimateVoice ─────────────────────────────────────────────────────────────

const PKG_TWO_SCENES = {
  scenes: [
    { id: 's1', narration: 'Hello world.' },
    { id: 's2', narration: 'Test narration here.' },
  ],
};

test('estimateVoice: returns correct char count for scenes', async () => {
  const { estimateVoice } = await import('../src/media/voice-engines.js');
  const { speechText } = await import('../src/media/tts.js');
  const expected = PKG_TWO_SCENES.scenes.reduce((n, s) => n + speechText(s.narration).length, 0);
  const result = estimateVoice('elevenlabs', PKG_TWO_SCENES);
  assert.equal(result.chars, expected);
});

test('estimateVoice: elevenlabs credits equals char count', async () => {
  const { estimateVoice } = await import('../src/media/voice-engines.js');
  const result = estimateVoice('elevenlabs', PKG_TWO_SCENES);
  assert.equal(result.credits, result.chars);
});

test('estimateVoice: kokoro has no credits field', async () => {
  const { estimateVoice } = await import('../src/media/voice-engines.js');
  const result = estimateVoice('kokoro', PKG_TWO_SCENES);
  assert.equal(result.credits, undefined);
});

test('estimateVoice: minutes come from VOICE_ENGINES table', async () => {
  const { estimateVoice, VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  const result = estimateVoice('indicf5', PKG_TWO_SCENES);
  assert.equal(result.minutes, VOICE_ENGINES.indicf5.timeEstimateMinutes);
});

// ── ttsWordsForRender (render.js) ─────────────────────────────────────────────
// A pure conversion function: sceneId-keyed TTS words (0-based, from scene file) → index-keyed
// absolute video times.

test('ttsWordsForRender: converts 0-based scene words to absolute video times', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const ttsWords = {
    s1: [{ text: 'Hello', start: 0.0, end: 0.5 }],
    s2: [{ text: 'world', start: 0.0, end: 0.4 }],
  };
  const sceneIds = ['s1', 's2'];
  const durations = [2.0, 3.0]; // s1 starts at 0, s2 starts at 2
  const result = ttsWordsForRender(ttsWords, sceneIds, durations);
  assert.equal(result.length, 2);
  // s1: absolute = 0 + 0-based = 0-based
  assert.equal(result[0][0].start, 0.0);
  assert.equal(result[0][0].end, 0.5);
  // s2: absolute = 2.0 + 0-based
  assert.equal(result[1][0].start, 2.0);
  assert.equal(result[1][0].end, 2.4);
});

test('ttsWordsForRender: returns null when ttsWords is null', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const result = ttsWordsForRender(null, ['s1'], [2.0]);
  assert.equal(result, null);
});

test('ttsWordsForRender: scene with no words returns null for that index', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const ttsWords = {
    s1: [{ text: 'Hello', start: 0.0, end: 0.5 }],
    // s2 has no words
  };
  const result = ttsWordsForRender(ttsWords, ['s1', 's2'], [2.0, 3.0]);
  assert.equal(result.length, 2);
  assert.ok(result[0] !== null);
  assert.equal(result[1], null);
});

test('ttsWordsForRender: preserves extra word properties', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const ttsWords = {
    s1: [{ text: 'Hello', start: 0.1, end: 0.5, extra: 'preserved' }],
  };
  const result = ttsWordsForRender(ttsWords, ['s1'], [5.0]);
  assert.equal(result[0][0].extra, 'preserved');
});

test('ttsWordsForRender: three scenes accumulate durations correctly', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const ttsWords = {
    s1: [{ text: 'a', start: 0.0, end: 0.3 }],
    s2: [{ text: 'b', start: 0.0, end: 0.2 }],
    s3: [{ text: 'c', start: 0.0, end: 0.4 }],
  };
  const durations = [2.0, 3.0, 4.0]; // s1@0, s2@2, s3@5
  const result = ttsWordsForRender(ttsWords, ['s1', 's2', 's3'], durations);
  assert.equal(result[0][0].start, 0.0);
  assert.equal(result[1][0].start, 2.0);
  assert.equal(result[2][0].start, 5.0);
});

test('ttsWordsForRender: does not mutate input ttsWords', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const original = { text: 'Hello', start: 0.0, end: 0.5 };
  const ttsWords = { s1: [original] };
  ttsWordsForRender(ttsWords, ['s1'], [3.0]);
  assert.equal(original.start, 0.0); // original unchanged
});

// ── Edge cases: voiceFor with only engine set ─────────────────────────────────

test('voiceFor: engine-only pkg.voice keeps base ElevenLabs fields intact', async () => {
  const { voiceFor } = await import('../src/media/voice-engines.js');
  const base = { provider: 'kokoro', elevenlabsVoiceId: 'base-id', elevenlabsModel: 'base-model' };
  const settings = { production: { voice: base } };
  const pkg = { voice: { engine: 'elevenlabs' } }; // no elevenlabsVoiceId or model override
  const result = voiceFor(settings, pkg);
  assert.equal(result.provider, 'elevenlabs');
  // Fields from base are preserved because no override was given
  assert.equal(result.elevenlabsVoiceId, 'base-id');
  assert.equal(result.elevenlabsModel, 'base-model');
});

// ── package-schema: voice field validation ────────────────────────────────────

test('packageSchema: accepts valid voice field', async () => {
  const { packageSchema } = await import('../src/content/package-schema.js');
  // Just parse the voice sub-schema portion
  const voiceSchema = packageSchema.shape.voice;
  const good = { engine: 'elevenlabs', elevenlabsVoiceId: 'abc', elevenlabsModel: 'eleven_multilingual_v2' };
  assert.ok(voiceSchema.safeParse(good).success);
});

test('packageSchema: voice field is optional (undefined passes)', async () => {
  const { packageSchema } = await import('../src/content/package-schema.js');
  const voiceSchema = packageSchema.shape.voice;
  assert.ok(voiceSchema.safeParse(undefined).success);
});

test('packageSchema: rejects unknown engine', async () => {
  const { packageSchema } = await import('../src/content/package-schema.js');
  const voiceSchema = packageSchema.shape.voice;
  const bad = { engine: 'unknown_engine' };
  assert.equal(voiceSchema.safeParse(bad).success, false);
});

test('packageSchema: voice elevenlabsVoiceId max 60 chars', async () => {
  const { packageSchema } = await import('../src/content/package-schema.js');
  const voiceSchema = packageSchema.shape.voice;
  const long61 = 'a'.repeat(61);
  assert.equal(voiceSchema.safeParse({ engine: 'elevenlabs', elevenlabsVoiceId: long61 }).success, false);
});

// ── ttsWordsForRender: boundary cases ────────────────────────────────────────

test('ttsWordsForRender: empty sceneIds returns empty array', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const result = ttsWordsForRender({}, [], []);
  assert.deepEqual(result, []);
});

test('ttsWordsForRender: multiple words per scene get correct offset', async () => {
  const { ttsWordsForRender } = await import('../src/media/render.js');
  const ttsWords = {
    s1: [
      { text: 'Hello', start: 0.0, end: 0.5 },
      { text: 'world', start: 0.6, end: 1.2 },
    ],
  };
  const result = ttsWordsForRender(ttsWords, ['s1'], [3.0]);
  // Scene s1 starts at 0, so both words stay as-is (0 + offset=0)
  assert.equal(result[0][0].start, 0.0);
  assert.equal(result[0][1].start, 0.6);
  assert.equal(result[0][1].end, 1.2);
});
