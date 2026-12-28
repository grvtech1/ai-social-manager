// The second hearing of a take, in the same job and right after the first one, whoever heard that (this laptop or Kaggle): the
// parts of his speech that got no words are cut out and heard alone by the offline model on this laptop. Once, never a second
// round: what still has no words then is kept with the take as "not understood".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';
import { hearParts } from '../media/asr-faster-whisper.js';
import { soundArgs } from '../cloud/asr-kaggle.js';
import { partsToHear, withHeardAgain, withUnheard } from '../edit/heard-again.js';
import { heardWords } from './takes-heard.js';

const soundOf = (take, levels) => levels(take.path, { exclude: take.meta.exclude ?? [], seconds: take.meta.takeLook?.seconds ?? null });

/** `change` on a take's words, each with the time measured from its sound beside it: { words, aligned }, or null when nothing changed. */
function changed(take, words, change) {
  const aligned = take.meta.transcriptAligned?.length === words.length ? take.meta.transcriptAligned : null;
  const before = words.map((w, i) => ({ w, al: aligned?.[i] ?? null }));
  const after = change(before);
  return after === before ? null : { words: after.map((p) => p.w), aligned: aligned && after.map((p) => p.al) };
}

/** The take's words with what nobody understood in its place, as an entry (src/edit/unheard.js); null when there is none. */
export async function showMissed({ take, stretches, levels }) {
  const sound = await soundOf(take, levels);
  return changed(take, take.meta.transcript.words, (pairs) => withUnheard(pairs, stretches, sound));
}

/**
 * The words of `transcript` (on the take file's clock) with those of the parts heard again in their place, and the measured
 * times that stand beside them: { words, aligned }, or null when nothing new was heard. `levels`: takeLevels();
 * `hear` is for the tests.
 */
export async function hearMissed({ take, transcript, stretches, language, levels, log = () => {}, hear = hearParts }) {
  const sound = await soundOf(take, levels);
  const parts = partsToHear(transcript.words, stretches, sound);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-again-'));
  try {
    const wav = path.join(work, 'take.wav');
    await ffmpeg(soundArgs(take.path, wav, take.meta.exclude), { timeoutMs: 10 * 60_000 });
    const found = heardWords(await hear(wav, parts, { language, levels: sound, log }));
    return changed(take, transcript.words, (pairs) => withHeardAgain(pairs, parts, found, sound));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
