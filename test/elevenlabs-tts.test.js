// H1: elevenlabs.js (credits) and tts.js (ElevenLabs with-timestamps, alignment → words)
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';

// ── elevenlabsCredits ─────────────────────────────────────────────────────────

function makeSecrets(key = null) {
  return { get: async () => key };
}

function subResp(data) {
  return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const SAMPLE_SUB = {
  character_count: 5000,
  character_limit: 10000,
  next_character_count_reset_unix: 1700000000,
};

test('elevenlabsCredits: returns null when no key configured', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets(null);
  const result = await elevenlabsCredits(secrets, { fetchImpl: async () => { throw new Error('should not call'); } });
  assert.equal(result, null);
});

test('elevenlabsCredits: returns credits when API responds ok', async () => {
  // Import fresh module without cached state from prior test
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets('key-abc');
  const result = await elevenlabsCredits(secrets, { fetchImpl: async () => subResp(SAMPLE_SUB) });
  assert.ok(result !== null);
  assert.equal(result.used, 5000);
  assert.equal(result.limit, 10000);
  assert.equal(result.left, 5000);
  assert.ok(typeof result.resetsAt === 'string');
});

test('elevenlabsCredits: returns null on non-ok HTTP status', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets('key-abc');
  const result = await elevenlabsCredits(secrets, { fetchImpl: async () => new Response('Forbidden', { status: 403 }) });
  assert.equal(result, null);
});

test('elevenlabsCredits: returns null when fetch throws', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets('key-abc');
  const result = await elevenlabsCredits(secrets, { fetchImpl: async () => { throw new Error('network error'); } });
  assert.equal(result, null);
});

test('elevenlabsCredits: never throws (no key)', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const badSecrets = { get: async () => { throw new Error('secrets broken'); } };
  const result = await elevenlabsCredits(badSecrets, { fetchImpl: async () => subResp(SAMPLE_SUB) });
  assert.equal(result, null);
});

test('elevenlabsCredits: sends xi-api-key header (not logged)', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets('secret-key-xyz');
  let capturedHeaders = null;
  const fetchImpl = async (url, opts) => {
    capturedHeaders = opts?.headers;
    return subResp(SAMPLE_SUB);
  };
  await elevenlabsCredits(secrets, { fetchImpl });
  assert.ok(capturedHeaders !== null);
  // The xi-api-key header must be set (but not necessarily the actual value logged/returned)
  const headers = capturedHeaders instanceof Headers ? Object.fromEntries(capturedHeaders) : capturedHeaders;
  assert.ok('xi-api-key' in headers || 'Xi-Api-Key' in headers);
});

test('elevenlabsCredits: calls subscription endpoint', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets('key-abc');
  let calledUrl = null;
  const fetchImpl = async (url) => { calledUrl = url; return subResp(SAMPLE_SUB); };
  await elevenlabsCredits(secrets, { fetchImpl });
  assert.ok(calledUrl?.includes('/v1/user/subscription'));
});

// ── alignmentToWords (exported from tts.js for testability) ──────────────────

test('alignmentToWords: converts single word', async () => {
  const { alignmentToWords } = await import('../src/media/tts.js');
  const alignment = {
    characters: ['H', 'e', 'l', 'l', 'o'],
    character_start_times_seconds: [0.0, 0.05, 0.1, 0.15, 0.2],
    character_end_times_seconds:   [0.05, 0.1, 0.15, 0.2, 0.5],
  };
  const words = alignmentToWords(alignment);
  assert.equal(words.length, 1);
  assert.equal(words[0].text, 'Hello');
  assert.equal(words[0].start, 0.0);
  assert.equal(words[0].end, 0.5);
});

test('alignmentToWords: converts two words separated by space', async () => {
  const { alignmentToWords } = await import('../src/media/tts.js');
  const alignment = {
    characters: ['H', 'i', ' ', 'y', 'o'],
    character_start_times_seconds: [0.0, 0.1, 0.2, 0.3, 0.4],
    character_end_times_seconds:   [0.1, 0.2, 0.3, 0.4, 0.6],
  };
  const words = alignmentToWords(alignment);
  assert.equal(words.length, 2);
  assert.equal(words[0].text, 'Hi');
  assert.equal(words[0].start, 0.0);
  assert.equal(words[0].end, 0.2);
  assert.equal(words[1].text, 'yo');
  assert.equal(words[1].start, 0.3);
  assert.equal(words[1].end, 0.6);
});

test('alignmentToWords: handles leading/trailing spaces', async () => {
  const { alignmentToWords } = await import('../src/media/tts.js');
  const alignment = {
    characters: [' ', 'h', 'i', ' '],
    character_start_times_seconds: [0.0, 0.1, 0.2, 0.3],
    character_end_times_seconds:   [0.1, 0.2, 0.3, 0.4],
  };
  const words = alignmentToWords(alignment);
  assert.equal(words.length, 1);
  assert.equal(words[0].text, 'hi');
});

test('alignmentToWords: empty alignment returns empty array', async () => {
  const { alignmentToWords } = await import('../src/media/tts.js');
  const alignment = {
    characters: [],
    character_start_times_seconds: [],
    character_end_times_seconds: [],
  };
  const words = alignmentToWords(alignment);
  assert.deepEqual(words, []);
});

test('alignmentToWords: handles multiple spaces between words', async () => {
  const { alignmentToWords } = await import('../src/media/tts.js');
  const alignment = {
    characters: ['a', ' ', ' ', 'b'],
    character_start_times_seconds: [0.0, 0.1, 0.2, 0.3],
    character_end_times_seconds:   [0.1, 0.2, 0.3, 0.5],
  };
  const words = alignmentToWords(alignment);
  assert.equal(words.length, 2);
  assert.equal(words[0].text, 'a');
  assert.equal(words[1].text, 'b');
});

// ── paidTts ElevenLabs with-timestamps integration ───────────────────────────

test('paidTts ElevenLabs: calls /with-timestamps endpoint', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { paidTts } = await import('../src/media/tts.js');

  const db = freshDb();
  const settings = settingsFor(db, {
    production: { voice: { provider: 'elevenlabs', elevenlabsVoiceId: 'v123', elevenlabsModel: 'eleven_multilingual_v2' } },
  });
  const dir = `${process.env.ASM_DATA_DIR}/el-ts-test`;
  fs.mkdirSync(dir, { recursive: true });

  const jobs = [{ sceneId: 's1', text: 'Hello', raw: path.join(dir, 'raw_0.mp3'), file: path.join(dir, 'voice_0.wav') }];
  let calledUrl = '';
  const fakeAudio = Buffer.alloc(2000, 0xaa);
  const alignment = {
    characters: ['H', 'e', 'l', 'l', 'o'],
    character_start_times_seconds: [0.0, 0.05, 0.1, 0.15, 0.2],
    character_end_times_seconds: [0.05, 0.1, 0.15, 0.2, 0.5],
  };

  const t = { mock: { method: () => {} } };
  // Use t.mock via globalThis mock inline — we inject fetchImpl via global mock
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    calledUrl = url;
    return new Response(JSON.stringify({ audio_base64: fakeAudio.toString('base64'), alignment }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const mockPricing = { elevenlabs: { perThousandChars: 0.30 } };
    const noopSecrets = { has: () => true, get: async () => 'el-key' };
    const voice = { elevenlabsVoiceId: 'v123', elevenlabsModel: 'eleven_multilingual_v2' };
    const result = await paidTts({ provider: 'elevenlabs', jobs, voice, db, secrets: noopSecrets, settings, jobId: null, contentId: null, _pricing: mockPricing });
    // Must call with-timestamps URL
    assert.ok(calledUrl.includes('/with-timestamps'), `Expected /with-timestamps in URL, got: ${calledUrl}`);
    // Must write audio bytes to raw file
    assert.ok(fs.existsSync(jobs[0].raw));
    const written = fs.readFileSync(jobs[0].raw);
    assert.deepEqual(written, fakeAudio);
    // Must return words
    assert.ok(result && typeof result === 'object', 'paidTts should return an object for ElevenLabs');
    assert.ok(result.words, 'words must be present in result');
    assert.ok(Array.isArray(result.words['s1']));
    assert.equal(result.words['s1'][0].text, 'Hello');
    assert.equal(result.words['s1'][0].start, 0.0);
    assert.equal(result.words['s1'][0].end, 0.5);
  } finally {
    globalThis.fetch = origFetch;
    db.close();
  }
});

test('paidTts ElevenLabs: returns costUsd in result object', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { paidTts } = await import('../src/media/tts.js');

  const db = freshDb();
  const settings = settingsFor(db, {
    production: { voice: { provider: 'elevenlabs', elevenlabsVoiceId: 'v123', elevenlabsModel: 'eleven_multilingual_v2' } },
  });
  const dir = `${process.env.ASM_DATA_DIR}/el-cost-test`;
  fs.mkdirSync(dir, { recursive: true });

  const jobs = [{ sceneId: 's1', text: 'Hello', raw: path.join(dir, 'raw_0.mp3'), file: path.join(dir, 'voice_0.wav') }];
  const fakeAudio = Buffer.alloc(2000, 0xaa);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ audio_base64: fakeAudio.toString('base64'), alignment: { characters: [], character_start_times_seconds: [], character_end_times_seconds: [] } }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });

  try {
    const mockPricing = { elevenlabs: { perThousandChars: 0.30 } };
    const noopSecrets = { has: () => true, get: async () => 'el-key' };
    const voice = { elevenlabsVoiceId: 'v123', elevenlabsModel: 'eleven_multilingual_v2' };
    const result = await paidTts({ provider: 'elevenlabs', jobs, voice, db, secrets: noopSecrets, settings, jobId: null, contentId: null, _pricing: mockPricing });
    assert.ok(typeof result.costUsd === 'number');
    assert.ok(result.costUsd >= 0);
  } finally {
    globalThis.fetch = origFetch;
    db.close();
  }
});

test('paidTts OpenAI: still returns costUsd (backward compatible)', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { paidTts } = await import('../src/media/tts.js');

  const db = freshDb();
  const settings = settingsFor(db, {
    production: { voice: { provider: 'openai', openaiModel: 'tts-1', openaiVoice: 'nova' } },
  });
  const dir = `${process.env.ASM_DATA_DIR}/oai-compat-test`;
  fs.mkdirSync(dir, { recursive: true });

  const jobs = [{ sceneId: 's1', text: 'Hello', raw: path.join(dir, 'raw_0.wav'), file: path.join(dir, 'voice_0.wav') }];

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(Buffer.alloc(2000, 0xff), { status: 200 });

  try {
    const mockPricing = { openai_tts: { perMillionChars: 15 } };
    const noopSecrets = { has: () => true, get: async () => 'key-test' };
    const voice = { openaiModel: 'tts-1', openaiVoice: 'nova' };
    const result = await paidTts({ provider: 'openai', jobs, voice, db, secrets: noopSecrets, settings, jobId: null, contentId: null, _pricing: mockPricing });
    // OpenAI returns an object with costUsd
    assert.ok(typeof result === 'object');
    assert.ok(typeof result.costUsd === 'number');
  } finally {
    globalThis.fetch = origFetch;
    db.close();
  }
});

// ── synthesiseScenes: pkg.voice override via voiceFor ────────────────────────

// ── elevenlabsCredits: resetsAt null when unix timestamp absent ───────────────

test('elevenlabsCredits: resetsAt is null when next_character_count_reset_unix is missing', async () => {
  const { elevenlabsCredits } = await import('../src/media/elevenlabs.js');
  const secrets = makeSecrets('key-abc');
  const noReset = { character_count: 100, character_limit: 1000 }; // no reset field
  const result = await elevenlabsCredits(secrets, { fetchImpl: async () => subResp(noReset) });
  assert.ok(result !== null);
  assert.equal(result.resetsAt, null);
});

// ── alignmentToWords: punctuation stays attached to words ────────────────────

test('alignmentToWords: punctuation stays attached to the word before it', async () => {
  const { alignmentToWords } = await import('../src/media/tts.js');
  const alignment = {
    characters: ['H', 'i', ',', ' ', 'y', 'o', 'u'],
    character_start_times_seconds: [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
    character_end_times_seconds:   [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
  };
  const words = alignmentToWords(alignment);
  // "Hi," is one token (comma is not whitespace), "you" is another
  assert.equal(words.length, 2);
  assert.equal(words[0].text, 'Hi,');
  assert.equal(words[1].text, 'you');
});

// ── synthesiseScenes: uses voiceFor so pkg.voice engine wins over settings ────

test('synthesiseScenes: uses voiceFor so pkg.voice engine wins over settings', async () => {
  // When pkg.voice.engine is kokoro but settings says elevenlabs, kokoro path runs.
  // We stub kokoro so it does not try to load the model.
  // This is a smoke test that the routing works — full render integration is not attempted.
  const { freshDb, settingsFor } = await import('./helpers.js');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { synthesiseScenes } = await import('../src/media/tts.js');

  const db = freshDb();
  const settings = settingsFor(db, {
    // Setup says elevenlabs, but the video overrides to kokoro
    production: { voice: { provider: 'elevenlabs', elevenlabsVoiceId: 'vid', elevenlabsModel: 'eleven_multilingual_v2' } },
  });
  const dir = `${process.env.ASM_DATA_DIR}/scene-pkg-voice-test`;
  fs.mkdirSync(dir, { recursive: true });

  const scenes = [{ id: 's1', narration: 'Hello world.' }];
  const pkg = { voice: { engine: 'kokoro' } };

  // Stub kokoro to avoid downloading model
  const origFetch = globalThis.fetch;
  let elevenlabsCalled = false;
  globalThis.fetch = async () => { elevenlabsCalled = true; return new Response('{}', { status: 200 }); };

  try {
    // kokoro will fail (no model in test env) but must not call elevenlabs fetch
    await synthesiseScenes({ scenes, dir, settings, db, secrets: { get: async () => null }, jobId: null, contentId: null, pkg })
      .catch(() => {}); // kokoro fails in test — that is expected; we just check fetch was not called
    assert.equal(elevenlabsCalled, false, 'ElevenLabs fetch must not be called when pkg.voice.engine is kokoro');
  } finally {
    globalThis.fetch = origFetch;
    db.close();
  }
});
