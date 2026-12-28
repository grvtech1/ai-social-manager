// Draft-only recording cleanup. Use the existing cut finder without card proposals.
// Level matching belongs to the join and the final -14 LUFS pass belongs to the renderer.
import { commandsEditorDraft, undoEditorDraft } from './edit-drafts.js';
import { openDraft, mainTake } from './editor-ai-pass.js';
import { aiFirstPass } from './ai-edit-batch.js';
import { cleanupPending } from './cleanup-results.js';
import { keptLinesOf, isCutIn, wordCutsOf } from './edit-words.js';
import { pauseScalesOf, pauseModes } from './story-plan.js';
import { pauseRulesOf } from './pause-rule.js';
import { currentVersion } from './store.js';
import { scaledRules } from '../edit/cut.js';
import { findPauses } from '../edit/fillers.js';
import { conflict } from '../core/errors.js';

// Count newly shortened gaps only, on the same kept words and layout for both scales.
function extraPauses(words, lines, cuts, mode, modes, scales, base) {
  if (scales[mode] <= 1) return 0;
  const subset = lines.filter(line => modes[line.sceneId] === mode);
  const gaps = rules => findPauses(words, subset, rules[mode], cuts);
  return gaps(scaledRules(1, base)).length - gaps(scaledRules(scales, base)).length;
}

function takeChanges(db, id, plan, takeId, modes, scales, base) {
  const lines = keptLinesOf(plan, takeId);
  const { words } = mainTake(db, id, lines);
  const prior = wordCutsOf(plan, takeId);
  const { commands } = aiFirstPass({ takeId, words, lines, rules: scaledRules(scales, base).face });
  const ranges = commands.find(c => c.type === 'words.cut')?.ranges ?? [];
  const already = isCutIn(prior);
  const proposed = isCutIn(ranges);
  const count = words.filter((_, i) => proposed(i) && !already(i)).length;
  const pauses = mode => extraPauses(words, lines, [...prior, ...ranges], mode, modes, scales, base);
  return { commands: count ? commands : [], count, face: pauses('face'), broll: pauses('broll') };
}

function cleanupBatch(db, settings, id, pkg) {
  const plan = pkg.takePlan;
  const lines = (plan?.lines ?? []).filter(l => l.status === 'kept' && l.takeId && l.end > l.start);
  if (plan?.engine !== 'lines' || !lines.length) throw conflict('Your recording needs words and a kept sentence first.');
  const scales = pauseScalesOf(plan, settings);
  const modes = scales.face > 1 || scales.broll > 1 ? pauseModes(db, settings, pkg) : {};
  const base = pauseRulesOf(db, pkg, currentVersion(db, id));
  const takes = [...new Set(lines.map(l => l.takeId))].map(t => takeChanges(db, id, plan, t, modes, scales, base));
  const count = key => takes.reduce((n, take) => n + take[key], 0);
  const face = count('face');
  const broll = count('broll');
  const level = settings.production.cleanup?.enabled === false && !pkg.editSettings?.mix?.levelVoice;
  // The renderer always includes captions. Do not pin the current style or change the script.
  const summary = { wordsCut: count('count'), pausesShortened: face + broll, partsLevelled: level ? lines.length : 0, captionsOn: false };
  const commands = [...takes.flatMap(t => t.commands),
    ...(face || broll ? [{ type: 'pauses.set', ...(face ? { face: 1 } : {}), ...(broll ? { broll: 1 } : {}) }] : []),
    ...(level ? [{ type: 'mix.set', levelVoice: true }] : [])];
  return { commands, summary };
}
export function runCleanup(db, settings, id, rev) {
  return db.tx(() => {
    const { draft, entries, cursor } = openDraft(db, id, rev);
    if (entries.slice(0, cursor).some(e => e.kind === 'cleanup') || cleanupPending(db, id)) {
      throw conflict('You already cleaned up this recording. Undo it or apply your edit first.');
    }
    const { commands, summary } = cleanupBatch(db, settings, id, draft.project.package);
    if (!commands.length) return { draft, summary, unchanged: true };
    const next = commandsEditorDraft(db, id, { commands, by: 'ai', why: 'Clean up my recording', expectedRev: rev },
      { kind: 'cleanup', summary });
    if (next.rev === rev) throw conflict('Your recording already has these changes.');
    return { draft: next, summary };
  });
}

export function undoCleanup(db, id, rev) {
  return db.tx(() => {
    const { entries, cursor } = openDraft(db, id, rev);
    const index = entries.slice(0, cursor).findLastIndex(e => e.kind === 'cleanup');
    if (index < 0) {
      if (cleanupPending(db, id)) throw conflict('This clean up is too old to undo. Review your edit before resetting.');
      throw conflict('There is no clean up to undo.');
    }
    if (index !== cursor - 1) throw conflict('Undo your later changes first. Your edit is safe.');
    return { draft: undoEditorDraft(db, id, rev), mode: 'undo' };
  });
}
