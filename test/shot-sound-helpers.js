// Test helpers for the sound of a repair shot: a good WAV + receipt pair built from the cues, without the sound engine.
import { sha256 } from '../src/core/util.js';
import { canonicalJson } from '../src/looks/shot-manifest.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { repairCues } from '../src/reels/shot-repair-cues.js';
import { PACK_FILES } from '../src/reels/shot-sound-check.js';

export const NAMES = new Set(['whoosh', 'thud', 'click']);
const SAMPLE_OF = { thud: 'impact-sounds/impactGeneric_light_001.ogg', click: 'interface-sounds/click_003.ogg' };

export function wavOf(frames, { channels = 2, rate = 48000, bits = 16, format = 1, extra = 0 } = {}) {
  const data = Buffer.alloc(frames * 1600 * channels * (bits / 8) + extra);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8, 'ascii');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(format, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * (bits / 8), 28);
  head.writeUInt16LE(channels * (bits / 8), 32);
  head.writeUInt16LE(bits, 34);
  head.write('data', 36, 'ascii');
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** A good pair for a 3 s repair shot: the cues of repairCues, the receipt the engine writes for them, a WAV of the right size. */
export function pair({ seconds = 3, fallback = false } = {}) {
  const { spec } = specFromLine({ line: { lineId: 's1', narration: 'Fix it' }, timing: { seconds }, action: 'repair' });
  const asked = repairCues({ spec, names: NAMES });
  const wav = wavOf(Math.round(seconds * 30));
  const events = asked.cues.map((c) => {
    const start = Math.round(c.t * 48000);
    const source = c.sfx === 'whoosh' ? { kind: 'synth', licence: 'original (synthesised in code)' }
      : fallback ? { kind: 'synth', licence: 'original (synthesised in code)', fallbackFrom: SAMPLE_OF[c.sfx], fallbackReason: `sample could not be loaded: ${SAMPLE_OF[c.sfx].split('/').pop()}` }
        : { kind: 'sample', file: SAMPLE_OF[c.sfx], sha256: PACK_FILES[SAMPLE_OF[c.sfx]].sha256, licence: 'CC0' };
    return { appliedDb: c.lvl, attackSample: start + 2, clipped: 'none', frame: Math.floor(c.t * 30 + 0.5), id: c.id, name: c.sfx, pin: true, placedSamples: [start, start + 5000], requestedDb: c.lvl, source, tS: c.t };
  });
  const receipt = { durationS: seconds, events, fps: 30, masterGain: 1, sampleRate: 48000, schema: 'aipop.sfx-receipt/1', stems: { mix: null, sfxDry: { file: 'sfx_dry.wav', sha256: sha256(wav) } } };
  return { asked, spec, wav, receipt, bytes: Buffer.from(canonicalJson(receipt), 'utf8') };
}
