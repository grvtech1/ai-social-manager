// diffProjects(before, after, ctx): the typed changes between two editor projects ({ package }), for the AI Edit
// proposal card and the change log. Pure: no I/O, no clock, no randomness; neither project nor ctx is changed.
// Every item: id, kind, labelKey, sceneId, before, after, oldRange / newRange (video seconds on the old render and the
// estimated new cut; null without a render), estimated (true when a number on the new clock is modelled), command (the
// editor command kind that applies it, or null) and the kind's own fields.
// Kinds in order: cut, order, captions_text, captions_style, layout, audio, timing, length (the video total), other, effects
// (only when ctx.effects, the carry result for the approved effects, is given).
import { validatePackage } from '../package-schema.js';
import { invalid } from '../../core/errors.js';
import { checkContextFits, parseContext } from './context.js';
import { collectEdits, createNewClock, createOldClock, placeItem } from './clock.js';
import { round3 } from './shared.js';
import { hasUnanchoredCues } from '../caption-follow.js';
import { analyzeScenes, diffOrder } from './order.js';
import { diffCuts } from './cut.js';
import { diffCaptionsStyle, diffCaptionsText } from './captions.js';
import { diffLayout } from './layout.js';
import { diffAudio } from './audio.js';
import { diffOther } from './other.js';
import { diffEffects } from './effects.js';
import { diffTiming, paceOf } from './timing.js';
import { diffSpeedRanges, speedLengthShift } from './speed.js';

function checkedPackage(project, which) {
  const checked = validatePackage(project?.package);
  if (!checked.ok) throw invalid(`The ${which} project is not a valid editor project`, checked.issues);
  return project.package;
}

export function diffProjects(beforeProject, afterProject, contextInput) {
  const before = checkedPackage(beforeProject, 'first');
  const after = checkedPackage(afterProject, 'second');
  const ctx = parseContext(contextInput);
  checkContextFits(ctx, before.scenes);
  const oldSpeed = paceOf(before, ctx);
  const structure = analyzeScenes(before.scenes, after.scenes);
  const oldClock = createOldClock(before, ctx);
  const cuts = diffCuts({ before, after, ctx, structure, oldClock, speed: oldSpeed });
  const newPace = paceOf(after, ctx);
  const edits = collectEdits({ cuts, structure, oldClock, ratio: oldSpeed / newPace });
  const newClock = createNewClock(oldClock, after.scenes.map((s) => s.id), edits);
  const shift = speedLengthShift(before, after, { ratio: oldSpeed / newPace, newPace, takeWords: ctx.takeWords });
  const lengths = { before: oldClock.duration, after: newClock.total == null ? null : round3(newClock.total + shift), complete: structure.adds.length === 0 };
  const captionsLocked = [before, after].some((pkg) => hasUnanchoredCues(pkg));
  return [
    ...cuts,
    ...diffOrder(structure, before.scenes, after.scenes, captionsLocked),
    ...diffCaptionsText(before, after, ctx),
    ...diffCaptionsStyle(before, after),
    ...diffLayout(before, after),
    ...diffAudio(before, after),
    ...diffTiming(before, after, ctx, lengths),
    ...diffSpeedRanges(before, after, ctx),
    ...diffOther(before, after, structure),
    ...diffEffects(ctx),
  ].map((item) => structuredClone(placeItem(item, oldClock, newClock)));
}
