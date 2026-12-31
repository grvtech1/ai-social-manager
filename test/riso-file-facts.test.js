// What a filed reel says about its voice, its music and its effects (src/riso/file/import-facts.js), and what the check of a video says about it.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-facts.test.js
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importDefSchema } from '../src/riso/file/import-def-schema.js';
import { checkSoundAndVoice, soundOf, voiceAsset } from '../src/riso/file/import-facts.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderChecks } from '../src/qc/checks.js';

const DEF = JSON.parse(readFileSync(new URL('./fixtures/riso-file/ep12-import-def.json', import.meta.url), 'utf8'));
const without = (...keys) => Object.fromEntries(Object.entries(DEF).filter(([k]) => !keys.includes(k)));
const issuesOf = (def) => (importDefSchema.safeParse(def).error?.issues ?? []).map((i) => i.path[0]);
const STOCK = { VOICE_SOURCE: 'stock', VOICE_ASSET_NAME: 'Shubh (a stock voice of Sarvam)', VOICE_LICENSE: 'Sarvam terms', VOICE_NOTE: 'The narration is an AI voice.' };

test('the reel states its voice: who speaks, its name, its licence and the note', () => {
  assert.deepEqual(issuesOf(DEF), []);
  for (const field of ['VOICE_SOURCE', 'VOICE_ASSET_NAME', 'VOICE_LICENSE', 'VOICE_NOTE', 'TTS_PROVIDER']) assert.deepEqual(issuesOf(without(field)), [field]);
  assert.deepEqual(issuesOf({ ...DEF, VOICE_SOURCE: 'an AI voice' }), ['VOICE_SOURCE'], 'a general description is no source');
});

test('consent is never assumed, and a stock voice is not his', () => {
  assert.deepEqual(issuesOf(without('VOICE_CONSENT')), ['VOICE_CONSENT']);
  assert.deepEqual(issuesOf({ ...DEF, VOICE_CONSENT: false }), ['VOICE_CONSENT']);
  assert.deepEqual(issuesOf({ ...DEF, ...STOCK, VOICE_SOURCE: 'own_clone' }), ['VOICE_SOURCE']);
  assert.deepEqual(issuesOf({ ...DEF, ...STOCK }), []);
  assert.deepEqual(issuesOf({ ...DEF, VOICE_NOTE: 'The pictures are stock footage; the voice is a clone of his own.' }), [], 'stock footage is no stock voice');
  assert.deepEqual(issuesOf({ ...DEF, VOICE_NOTE: 'The narration is a stock voice of ElevenLabs.' }), ['VOICE_SOURCE']);
  assert.deepEqual(issuesOf({ ...DEF, VOICE_SOURCE: 'own_recording' }), ['TTS_PROVIDER'], 'the check of a video knows a recording by "upload"');
  assert.deepEqual(issuesOf({ ...DEF, VOICE_SOURCE: 'own_recording', TTS_PROVIDER: 'upload' }), []);
  const stock = voiceAsset({ ...DEF, ...STOCK });
  assert.deepEqual([stock.usage_rights, stock.voice_consent], ['licensed', false], 'a consent left in the file counts for no other voice');
  assert.deepEqual([voiceAsset(DEF).usage_rights, voiceAsset(DEF).voice_consent], ['owned', true]);
});

test('music and effects: "none", stated whole, or not known', () => {
  assert.deepEqual(soundOf({ MUSIC: 'none', SFX: 'none' }), { note: 'There is no music. There are no sound effects.', assets: [] });
  const silent = soundOf({});
  assert.deepEqual(silent.assets.map((a) => [a.kind, a.usage_rights]), [['music', 'unknown'], ['sfx', 'unknown']]);
  assert.match(silent.note, /Music: where from is not known/);
  const { platforms: _p, ...nowhere } = DEF.MUSIC;
  assert.deepEqual(issuesOf({ ...DEF, MUSIC: nowhere }), ['MUSIC'], 'music says where it may be used');
  assert.deepEqual(issuesOf({ ...DEF, SFX: { name: 'whoosh', origin: 'a pack' } }), ['SFX']);
  assert.deepEqual(issuesOf({ ...DEF, SFX: { ...DEF.SFX, usage_rights: 'unknown' } }), ['SFX']);
  assert.deepEqual(issuesOf({ ...DEF, SFX: 'made in code' }), ['SFX']);
});

test('a reel that leaves something out is held, and the message names what is missing', () => {
  const of = (def, spoken = 'namaste') => checkSoundAndVoice({ assets: [voiceAsset(def), ...soundOf(def).assets], spoken });
  assert.equal(of(DEF).ok, true);
  assert.match(of(without('MUSIC')).detail, /State MUSIC in import_def\.json/);
  assert.match(of(without('SFX')).detail, /State SFX in import_def\.json/);
  assert.match(of(without('VOICE_SOURCE')).detail, /State VOICE_SOURCE/);
  assert.match(of(without('VOICE_CONSENT')).detail, /State VOICE_CONSENT/);
  assert.match(checkSoundAndVoice({ assets: [], spoken: 'namaste' }).detail, /no voice is named/);
  assert.equal(checkSoundAndVoice({ assets: [], spoken: ' ' }).ok, true, 'a silent film needs no voice');
});

test('the check of a video: a stock voice is looked at, a clone without his consent is a warning, a stated one is neither', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async (t) => {
  const settings = settingsFor(freshDb());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-voice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const film = path.join(dir, 'final.mp4');
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x606060:s=108x192:r=30:d=1', '-f', 'lavfi', '-i', 'sine=frequency=300:d=1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-c:a', 'aac', film]);
  const voiceRow = async (voice) => (await renderChecks({ video_path: film, dir, duration_s: 1, probe_json: '{}', assets_json: JSON.stringify([{ kind: 'tts_voice', name: 'V', origin: 'generated', ...voice }]), timings_json: '{"scenes":[],"captionIssues":[],"slideIssues":[]}' }, { settings })).find((c) => c.id === 'assets.voice');
  assert.equal((await voiceRow({ voice_source: 'stock', license: 'Sarvam terms' })).status, 'manual');
  assert.equal((await voiceRow({ voice_consent: true })).status, 'pass', 'an older import has no voice_source: a new check does not hold its post');
  assert.equal((await voiceRow({ voice_source: 'own_clone' })).status, 'warn', 'a clone without consent');
  assert.equal((await voiceRow({ voice_source: 'own_clone', voice_consent: true })).status, 'pass');
  assert.equal((await voiceRow({ voice_source: 'own_recording' })).status, 'pass');
});
