// The heard words of his recording made ready before they are kept (src/edit/heard-finish.js): for a video that starts from his
// recording, and for words a recogniser heard. A script says itself what he says, and words he saved by hand are his.
import { currentVersion } from './store.js';
import { isRecordingOrigin, typedFor } from './recording-origin.js';
import { putBack, wordPairs } from './word-fixes.js';
import { finishWords } from '../edit/heard-finish.js';

/** { transcript, aligned } as they are kept: `aligned` stays word by word beside the words. */
export function finished(db, take, transcript, aligned) {
  const pkg = transcript.method === 'asr' ? currentVersion(db, take.content_id)?.package : null;
  if (!pkg || !isRecordingOrigin(pkg)) return { transcript, aligned };
  const beside = aligned ? transcript.words.map((w, i) => ({ ...w, al: aligned[i] ?? null })) : transcript.words;
  const words = finishWords(beside, { typed: typedFor(pkg), pairs: wordPairs(db), kept: putBack(db, take.content_id) });
  return aligned
    ? { transcript: { ...transcript, words: words.map(({ al: _al, ...w }) => w) }, aligned: words.map((w) => w.al) }
    : { transcript: { ...transcript, words }, aligned };
}
