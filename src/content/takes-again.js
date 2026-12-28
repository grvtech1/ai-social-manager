// The second hearing of a take, in the same job and right after the first one, whoever heard that (this laptop or Kaggle): the
// parts of his speech that got no words are cut out and heard alone by the offline model on this laptop. Once, never a second
// round: what still has no words then is kept with the take as "not understood".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';
import { hearParts } from '../media/asr-faster-whisper.js';
import { soundArgs } from '../cloud/asr-kaggle.js';
import { partsToHear, withHeardAgain } from '../edit/heard-again.js';
import { heardWords } from './takes-heard.js';

/**
 * The words of `transcript` (on the take file's clock) with those of the parts heard again in their place, and the measured
 * times that stand beside them: { words, aligned }, or null when nothing new was heard. `levels`: takeLevels();
 * `hear` is for the tests.
 */
export async function hearMissed({ take, transcript, stretches, language, levels, log = () => {}, hear = hearParts }) {
  const sound = await levels(take.path, { exclude: take.meta.exclude ?? [], seconds: take.meta.takeLook?.seconds ?? null });
  const parts = partsToHear(transcript.words, stretches, sound);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-again-'));
  try {
    const wav = path.join(work, 'take.wav');
    await ffmpeg(soundArgs(take.path, wav, take.meta.exclude), { timeoutMs: 10 * 60_000 });
    const found = heardWords(await hear(wav, parts, { language, levels: sound, log }));
    const aligned = take.meta.transcriptAligned?.length === transcript.words.length ? take.meta.transcriptAligned : null;
    const before = transcript.words.map((w, i) => ({ w, al: aligned?.[i] ?? null }));
    const after = withHeardAgain(before, parts, found, sound);
    return after === before ? null : { words: after.map((p) => p.w), aligned: aligned && after.map((p) => p.al) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
