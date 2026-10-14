// Hinglish captions from Deepgram: Devanagari words become Hinglish in Latin script, script names are boosted as
// keyterms, the request opts out of training, and the render falls back to the PC's Whisper when Deepgram cannot
// answer. Deepgram is a fake here: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { romaniseToken, romaniseText } from '../src/media/romanise.js';
import { keytermsFrom, transcribeDeepgram } from '../src/media/asr-deepgram.js';
import { hearRecording } from '../src/media/timing.js';
import { settingsFor, freshDb } from './helpers.js';

test('Devanagari becomes Hinglish the way creators write it; English words stay', () => {
  assert.equal(romaniseText('क्या तुम भी ChatGPT को हर बार अपना intro देते हो?'), 'kya tum bhi ChatGPT ko har baar apna intro dete ho?');
  assert.equal(romaniseText('यह झंझट ख़त्म हो जाता है'), 'ye jhanjhat khatam ho jaata hai');
  assert.equal(romaniseText('समझना सीखना पढ़ाई ज़रूरत कमरा नमस्ते'), 'samajhna seekhna padhai zaroorat kamra namaste');
  assert.equal(romaniseToken('हूं,'), 'hoon,');
  assert.equal(romaniseText('बताओ दिखाऊंगा दिखाओगे'), 'batao dikhaunga dikhaoge');
  assert.equal(romaniseToken('BCom'), 'BCom');
  assert.equal(romaniseToken('2026'), '2026');
});

test('keyterms come from the script: names and English terms, runs kept together, plain words skipped', () => {
  const scenes = [
    { narration: 'Kya tum bhi ChatGPT ko har baar apna intro dete ho? Iska naam hai Custom Instructions.' },
    { narration: 'Main BCom student hoon. GPT-6 Astra aur Gemini 4 Argon dono try karo.' },
  ];
  const terms = keytermsFrom(scenes);
  for (const t of ['ChatGPT', 'Custom Instructions', 'BCom', 'GPT-6 Astra', 'Gemini 4 Argon']) assert.ok(terms.includes(t), `${t} in ${JSON.stringify(terms)}`);
  assert.ok(!terms.includes('Kya') && !terms.includes('Main'), 'sentence-initial words are not names');
});

async function tinyWav(name) {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, name);
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '1', '-ar', '48000', file], { timeoutMs: 60_000 });
  return file;
}

test('Deepgram request: nova-3 multi, opted out of training, keyterms sent, key only in the header; words romanised', async () => {
  const wav = await tinyWav('dg-ok.wav');
  let seen = null;
  const fake = async (url, init) => {
    seen = { url: new URL(url), init };
    return new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: 'x', words: [
      { word: 'क्या', punctuated_word: 'क्या', start: 0, end: 0.3, confidence: 0.99 },
      { word: 'chatgpt', punctuated_word: 'ChatGPT', start: 0.3, end: 0.9, confidence: 0.98 },
      { word: 'है', punctuated_word: 'है.', start: 0.9, end: 1.1, confidence: 0.97 },
    ] }] }] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const r = await transcribeDeepgram(wav, { apiKey: 'dg-test-key', keyterms: ['ChatGPT', 'Custom Instructions'], fetchImpl: fake });
  assert.deepEqual(r.words.map((w) => w.text), ['kya', 'ChatGPT', 'hai.']);
  assert.equal(r.words[1].start, 0.3);
  assert.equal(seen.url.searchParams.get('model'), 'nova-3');
  assert.equal(seen.url.searchParams.get('language'), 'multi');
  assert.equal(seen.url.searchParams.get('mip_opt_out'), 'true');
  assert.deepEqual(seen.url.searchParams.getAll('keyterm'), ['ChatGPT', 'Custom Instructions']);
  assert.equal(seen.init.headers.Authorization, 'Token dg-test-key');
  assert.ok(!seen.url.href.includes('dg-test-key'), 'the key never goes in the URL');
  assert.ok(!fs.existsSync(`${wav}.dg16k.wav`), 'the small upload copy is removed');

  const refused = async () => new Response('{"err_msg":"Invalid credentials"}', { status: 401 });
  await assert.rejects(transcribeDeepgram(wav, { apiKey: 'bad', fetchImpl: refused }), /401 \(the key was refused\)/);
  await assert.rejects(transcribeDeepgram(wav, { apiKey: null, fetchImpl: fake }), /Deepgram API key is not set/);
});

test('the render hears with Deepgram when chosen and keyed, and falls back to the PC\'s Whisper when it fails', async () => {
  const db = freshDb('deepgram-hear');
  const settings = settingsFor(db, { production: { timing: { method: 'deepgram' } } });
  const secrets = { get: async (name) => (name === 'deepgram_api_key' ? 'k' : null) };
  const heardBy = [];
  const deepgram = async (wav, { keyterms }) => {
    heardBy.push(['deepgram', keyterms]);
    return { text: 'kya', words: [{ text: 'kya', start: 0, end: 0.3 }], ms: 5, engine: 'Deepgram Nova-3 (multi)' };
  };
  const whisper = async () => {
    heardBy.push(['whisper']);
    return { text: 'w', words: [{ text: 'w', start: 0, end: 0.2 }], ms: 5 };
  };
  const prev = process.env.ASM_DISABLE_WHISPER;
  process.env.ASM_DISABLE_WHISPER = '0';
  try {
    const ok = await hearRecording({ wav: 'x.wav', language: 'hinglish', settings, secrets, keyterms: ['ChatGPT'], deepgram, transcribe: whisper });
    assert.equal(ok.heard.engine, 'Deepgram Nova-3 (multi)');
    assert.deepEqual(heardBy.shift(), ['deepgram', ['ChatGPT']]);

    const broken = async () => { throw new Error('Deepgram answered 503'); };
    const fallback = await hearRecording({ wav: 'x.wav', language: 'hinglish', settings, secrets, deepgram: broken, transcribe: whisper });
    assert.equal(fallback.heard.text, 'w');
    assert.deepEqual(heardBy.shift(), ['whisper']);

    const noKey = await hearRecording({ wav: 'x.wav', language: 'hinglish', settings, secrets: { get: async () => null }, deepgram, transcribe: whisper });
    assert.equal(noKey.heard.text, 'w', 'no key: the PC\'s Whisper');
    const whisperOnly = await hearRecording({ wav: 'x.wav', language: 'hinglish', settings: settingsFor(db, { production: { timing: { method: 'whisper' } } }), secrets, deepgram, transcribe: whisper });
    assert.equal(whisperOnly.heard.text, 'w');
    assert.ok(!heardBy.some(([e]) => e === 'deepgram'), 'Deepgram only when chosen');
  } finally {
    if (prev === undefined) delete process.env.ASM_DISABLE_WHISPER;
    else process.env.ASM_DISABLE_WHISPER = prev;
  }
});
