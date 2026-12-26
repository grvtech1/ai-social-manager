// UI3 "Before the voice is made", point 3: what became of the order he wrote in the box. Pure: `chat` of the storyboard answer
// ({ status, error, text, result: { by, reply, changed, errors, unchanged?, versionNo?, draftRev?, proposal? } }) in, our own words out. The app's
// sentences are never shown as they are: the known ones have words here, any other stop is "It stopped" with the list of jobs. Only what the AI wrote
// back is quoted, and it is said that the AI wrote it.
import { fmt } from '../../strings/en.js';
import { SAY } from '../../strings/en.plan-watch.js';

/** Who reads an order that the app cannot read by itself (the rule of src/ai/edit-ai.js): 'google' | 'local' | 'main' (it can cost) | 'none'. */
export function readerOf(ai) {
  if (ai?.mode === 'local' || ai?.mode === 'main') return ai.mode;
  return ai?.gemini === true && ai.billed !== true ? 'google' : 'none';
}

const AT_WORK = new Set(['queued', 'running']);
// src/content/edit-chat.js: what it says when no AI is set up, and when the script moved under the change
const NO_AI = /^Say it simply/;
const MOVED = /^The script changed while/;

const listOf = (numbers) => (numbers.length < 2 ? `${numbers[0]}` : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`);
const say = (state, text, more = {}) => Object.freeze({ state, text, order: '', quote: '', edit: false, jobs: false, ...more });

function failed(error) {
  if (NO_AI.test(error)) return say('bad', SAY.noAi);
  if (MOVED.test(error)) return say('bad', SAY.moved);
  return say('bad', SAY.stopped, { jobs: true });
}

function finished(result) {
  const changed = Array.isArray(result?.changed) ? result.changed : [];
  const quote = result?.by === 'ai' && result.reply ? fmt(SAY.ai, { reply: result.reply }) : '';
  if (result?.draftRev) return say('ok', SAY.draft, { edit: true });
  if (result?.proposal) return say('ok', SAY.proposal, { edit: true });
  if (result?.unchanged) return say('ok', SAY.same);
  if (changed.length) {
    const words = fmt(changed.length === 1 ? SAY.doneOne : SAY.doneMany, { n: listOf(changed) });
    return say('ok', result.errors?.length ? `${words} ${SAY.some}` : words, { quote });
  }
  if (result?.versionNo) return say('ok', SAY.doneOther, { quote });
  return say('bad', SAY.none, { quote });
}

/** His last order: { state: 'busy' | 'ok' | 'bad', text, order (his words, while they are carried out), quote (the AI's own answer), edit (the way to Edit), jobs (the way to the list) }, or null. */
export function sayOf(chat) {
  if (!chat) return null;
  if (AT_WORK.has(chat.status)) return say('busy', SAY.busy, { order: String(chat.text ?? '') });
  return chat.status === 'succeeded' ? finished(chat.result) : failed(String(chat.error ?? ''));
}
