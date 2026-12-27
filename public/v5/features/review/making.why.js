// Why a video was not made, in plain words, or '' when the reason is only clear to a builder. Never a path, a code or a key.
import { STRINGS as OLDER } from '../../../v2/strings/en.js';
import { plainProblem } from '../settings/ops.text.model.js';

const TOOL = /ffmpeg|ffprobe|python/i; // what such a tool says is for a builder, also when a rule for services would turn it into a sentence
const BUILDER = /<path>|\b(?:candidate|manifest|narration|transcri\w+|render\w*|jobs?|queue\w*|worker|payload|chunk|PCM|WAV|hash|probe|seed|clock|binding|assembl\w*|version|exited|code|undefined|null|Operations)\b/i;

export function plainWhy(raw) {
  const text = plainProblem(raw).replace(/([.!?]?)\s+—\s+/g, (_, end) => `${end || '.'} `); // the queue keeps "what — what to do"
  return text === OLDER.settingsA.plain.other || TOOL.test(raw) || BUILDER.test(text) ? '' : text;
}
