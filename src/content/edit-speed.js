// Pure: a part of his take played faster (phase 1 `speed.range`): 1.15x, 1.2x or 1.25x, or back at Normal (speed
// null). Ranges live in takePlan.speedRanges ([{ takeId, firstWord, lastWord, from, to, speed }], indices in the take's
// saved words, times on its transcript clock). The newest range replaces any overlap with older ones of that take.
// Every function returns new objects; no input is changed.
import { invalid } from '../core/errors.js';
import { MAX_SPEED_RANGES } from './package-schema.js';
import { STALE_WORDS, fitsWords, insideLine, keptLinesOf, measuredWords } from './edit-words.js';

/** The ranges of one take, sorted by first word. */
export const speedRangesOf = (plan, takeId) => (plan?.speedRanges ?? []).filter((r) => r.takeId === takeId).sort((a, b) => a.firstWord - b.firstWord);

/** The parts of `range` (an index range with its speed) that [firstWord, lastWord] does not cover, timed by `words`. */
function outside(range, firstWord, lastWord, words) {
  if (lastWord < range.firstWord || firstWord > range.lastWord) return [range];
  const part = (a, b) => ({ takeId: range.takeId, firstWord: a, lastWord: b, from: words[a].start, to: words[b].end, speed: range.speed });
  return [
    ...(firstWord > range.firstWord ? [part(range.firstWord, firstWord - 1)] : []),
    ...(lastWord < range.lastWord ? [part(lastWord + 1, range.lastWord)] : []),
  ].filter((r) => r.to > r.from);
}

/** The plan with `takeId`'s ranges replaced (other takes keep theirs; sorted by take, then word; none left = no list). */
function withTakeRanges(plan, takeId, ranges) {
  const others = (plan.speedRanges ?? []).filter((r) => r.takeId !== takeId);
  const speedRanges = [...others, ...ranges].sort((a, b) => a.takeId.localeCompare(b.takeId) || a.firstWord - b.firstWord);
  if (speedRanges.length > MAX_SPEED_RANGES) throw invalid(`A video holds at most ${MAX_SPEED_RANGES} speed changes. Set some parts back to Normal first.`);
  const { speedRanges: _old, ...rest } = plan;
  return speedRanges.length ? { ...rest, speedRanges } : rest;
}

/**
 * A new plan with words firstWord..lastWord of the take at `speed` (null = Normal). context.takeWords: the take's
 * saved words. Refused with a plain message for words outside a kept sentence, estimated words, or stored ranges
 * whose words changed since (a new transcript).
 */
export function applySpeedRange(plan, command, { takeWords } = {}) {
  if (plan.engine !== 'lines') throw invalid('Plan the takes line by line before changing the speed of a part');
  const words = takeWords;
  const chosen = measuredWords(words, command.firstWord, command.lastWord);
  const lines = keptLinesOf(plan, command.takeId);
  if (command.speed !== null && !chosen.every((w) => lines.some((l) => insideLine(w, l)))) throw invalid('Speed up only words inside a kept sentence');
  const prior = speedRangesOf(plan, command.takeId);
  if (prior.some((r) => !fitsWords(words, r.firstWord, r.lastWord, r.from, r.to))) throw invalid(STALE_WORDS);
  const kept = prior.flatMap((r) => outside(r, command.firstWord, command.lastWord, words));
  const from = words[command.firstWord].start;
  const to = words[command.lastWord].end;
  if (command.speed !== null && !(to > from)) throw invalid('Those words have no length in the transcript. Choose a longer part.');
  const added = command.speed === null ? [] : [{ takeId: command.takeId, firstWord: command.firstWord, lastWord: command.lastWord, from, to, speed: command.speed }];
  return withTakeRanges(plan, command.takeId, [...kept, ...added]);
}
