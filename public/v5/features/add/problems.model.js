// UI3: why a video he added was not saved, for its row in the list. The kinds are the ones the Record screen knows
// (record/errors.model.js); the words are for a file he chose. Pure.
import { ADD } from '../../strings/en.add.js';
import { fmt } from '../../strings/en.js';
import { lostReply } from '../../core/write-guard.js';
import { uploadProblem } from '../record/errors.model.js';

const UNREADABLE = /could not read this media file|does not match/i; // the server's answers for a broken or half-copied video

/** { key, why } of an error from saving a file: a key of ADD.problems. */
export function problemOf(err) {
  if (err?.status === 500 && lostReply(err)) return { key: 'fault', why: '' }; // it answered, but cannot say what went wrong
  const { key, why } = uploadProblem(err);
  return key === 'failed' && UNREADABLE.test(why) ? { key: 'unreadable', why: '' } : { key, why };
}

const stop = (s) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

export const problemWords = ({ key, why }) => fmt(ADD.problems[key] ?? ADD.problems.failed, { why: stop(why) });
