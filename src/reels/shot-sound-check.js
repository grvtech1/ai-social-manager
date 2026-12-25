// The check of a made sound pair (P07): the stem WAV and the receipt `aipop.sfx-receipt/1` the sound engine wrote for a 3D repair shot.
//   checkSoundPair({ wav, receipt, asked }) -> frozen { state: 'ready' | 'fallback', stemSha256, receiptSha256, events: [{ id, frame, t, kind }] }
//     wav, receipt  the bytes of the two files (Buffers); asked  the result of repairCues (src/reels/shot-repair-cues.js)
//   It throws SoundCheckError (plain words, no path) when anything is not as asked. Pure: no file, no clock. The same check runs when the job makes the pair and again on the copies
//   the save makes, so a file that changed in between is never trusted.
// 'ready' = every sound came from where the recipe says; 'fallback' = a recorded sample could not be used and the engine's own synthetic sound took its place (the receipt says so).
// Samples are checked against PACK_FILES, the two approved CC0 recordings (their size and sha256), never against a name alone.
import { sha256 } from '../core/util.js';
import { canonicalJson } from '../looks/shot-manifest.js';

export const SOUND_LIMITS = Object.freeze({ wavBytes: 3 * 1024 * 1024, receiptBytes: 64 * 1024 });
/** The recordings the recipe may use (Kenney, CC0): relative name -> size and sha256 of the file. Anything else is not played. */
export const PACK_FILES = Object.freeze({
  'impact-sounds/impactGeneric_light_001.ogg': Object.freeze({ bytes: 5636, sha256: 'c3cd1c073d186ae8fa35788ba94de581f1826e7427a7bb26490b2695fac18efa' }),
  'interface-sounds/click_003.ogg': Object.freeze({ bytes: 4371, sha256: '2fa929138bc3a0f432696588f66eac94b8f6d463905ec8808c6461ce4b054292' }),
});

const SCHEMA = 'aipop.sfx-receipt/1';
const FPS = 30;
const RATE = 48000;
const SAMPLES_PER_FRAME = RATE / FPS;
const MIXER_DB = Object.freeze([-40, 6]);
const HEX = /^[0-9a-f]{64}$/;

export class SoundCheckError extends Error {
  constructor(why) {
    super(`The sound is not usable: ${why}.`);
    this.name = 'SoundCheckError';
  }
}
const no = (why) => new SoundCheckError(why);
const frameOf = (seconds) => Math.floor(seconds * FPS + 0.5); // halves up, as the engine's receipt

/** The data of a PCM 16-bit stereo 48 kHz WAV with exactly `frames` picture frames of samples (a plain 44-byte header, nothing after the data). */
function checkWav(wav, frames) {
  if (!Buffer.isBuffer(wav) || wav.length < 44 || wav.length > SOUND_LIMITS.wavBytes) throw no('the sound file has the wrong size');
  const tag = (at, text) => wav.toString('ascii', at, at + text.length) === text;
  if (!tag(0, 'RIFF') || !tag(8, 'WAVE') || !tag(12, 'fmt ') || !tag(36, 'data') || wav.readUInt32LE(16) !== 16) throw no('the sound file is not a plain WAV');
  const ok = wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 2 && wav.readUInt32LE(24) === RATE && wav.readUInt16LE(34) === 16;
  if (!ok) throw no('the sound file is not 16-bit stereo at 48 kHz');
  const data = wav.readUInt32LE(40);
  if (data !== frames * SAMPLES_PER_FRAME * 4 || wav.length !== 44 + data || wav.readUInt32LE(4) !== 36 + data) throw no('the sound file is not as long as the shot');
}

/** The receipt as an object, only when its bytes are valid UTF-8 JSON in the engine's canonical form. */
function parseReceipt(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > SOUND_LIMITS.receiptBytes) throw no('the receipt has the wrong size');
  let text;
  let value;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    value = JSON.parse(text);
  } catch {
    throw no('the receipt is not valid text');
  }
  if (canonicalJson(value) !== text) throw no('the receipt is not in its canonical form');
  return value;
}

function checkSource(source, cue) {
  if (source?.kind === 'synth') {
    const fell = source.fallbackFrom !== undefined;
    if (fell && (!Object.hasOwn(PACK_FILES, source.fallbackFrom) || typeof source.fallbackReason !== 'string')) throw no(`the ${cue.id} sound names a sample that is not approved`);
    return fell;
  }
  const known = Object.hasOwn(PACK_FILES, source?.file) ? PACK_FILES[source.file] : null;
  if (source?.kind !== 'sample' || !known || source.sha256 !== known.sha256 || source.licence !== 'CC0') throw no(`the ${cue.id} sound is not an approved recording`);
  return false;
}

function checkEvent(e, cue, n) {
  const fail = (what) => no(`the ${cue.id} sound ${what}`);
  if (e?.id !== cue.id || e.name !== cue.sfx || e.pin !== true) throw fail('is not the one asked for');
  if (e.tS !== cue.t || e.requestedDb !== cue.lvl || e.frame !== frameOf(cue.t)) throw fail('is at another time or level');
  const db = e.appliedDb;
  if (!(typeof db === 'number' && Number.isFinite(db) && db >= MIXER_DB[0] && db <= MIXER_DB[1])) throw fail('has a level the mixer would refuse');
  const [a, b] = Array.isArray(e.placedSamples) ? e.placedSamples : [];
  if (!(Number.isInteger(a) && Number.isInteger(b) && a === Math.round(cue.t * RATE) && b > a && b <= n)) throw fail('is not placed where it was asked');
  if (e.clipped !== 'none' && e.clipped !== 'tail') throw fail('is cut at its start');
  if (!(Number.isInteger(e.attackSample) && e.attackSample >= a && e.attackSample < b)) throw fail('has no attack inside its place');
  return checkSource(e.source, cue);
}

export function checkSoundPair({ wav, receipt, asked }) {
  const frames = Math.round(asked.durationS * FPS);
  checkWav(wav, frames);
  const r = parseReceipt(receipt);
  if (r.schema !== SCHEMA || r.fps !== FPS || r.sampleRate !== RATE || r.durationS !== asked.durationS) throw no('the receipt is for another kind or length of sound');
  const stemSha256 = sha256(wav);
  const dry = r.stems?.sfxDry;
  if (r.stems?.mix !== null || dry?.file !== 'sfx_dry.wav' || dry.sha256 !== stemSha256 || !HEX.test(stemSha256)) throw no('the receipt names another sound file');
  if (!Array.isArray(r.events) || r.events.length !== asked.cues.length) throw no('the receipt does not hold exactly the asked sounds');
  const n = frames * SAMPLES_PER_FRAME;
  const fell = asked.cues.map((cue, i) => checkEvent(r.events[i], cue, n));
  const seat = r.events[asked.cues.findIndex((c) => c.id === 'seat')];
  const contact = asked.seatFrame * SAMPLES_PER_FRAME;
  if (seat.placedSamples[0] !== contact || seat.attackSample - contact < 0 || seat.attackSample - contact > SAMPLES_PER_FRAME) throw no('the seat sound is not on the contact frame');
  return Object.freeze({
    state: fell.some(Boolean) ? 'fallback' : 'ready',
    stemSha256,
    receiptSha256: sha256(receipt),
    events: Object.freeze(asked.cues.map((c, i) => Object.freeze({ id: c.id, frame: r.events[i].frame, t: r.events[i].tS, kind: c.kind }))),
  });
}
