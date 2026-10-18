// The golden gate (editor plan Phase 3.4): a learned rule that changes how his takes are joined must not break review
// 104's approved edit before it goes live. Review 104 is planned again from its takes, with the words and sound levels
// as recorded (test/fixtures/edit-104*.json, kept with the tests; rules are confirmed on this PC, where they are), once
// with Setup as it is and once with the rule's value. The new plan must keep the same lines in the same order, his pace
// within 1.00-1.05x, every pause between his pieces at 0.13 s or more (review 102's rushed pauses were 0.12 s), and
// 104's length within 10% of today's.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { tokensOf } from '../edit/tokens.js';
import { scriptLines } from '../edit/lines.js';
import { chooseStory } from '../edit/choose.js';
import { buildEdit, SPEED } from '../edit/plan.js';

export const GATE = Object.freeze({ minPause: 0.13, lengthWithin: 0.1 });
const FIXTURES = path.join(paths.root, 'test', 'fixtures');

/** Review 104's edit as a function of the edit settings, or null when its takes are not on this computer. */
export function golden104({ dir = FIXTURES } = {}) {
  const files = ['edit-104.json', 'edit-104-levels.json'].map((f) => path.join(dir, f));
  if (!files.every((f) => fs.existsSync(f))) return null;
  const [fx, lv] = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const levelsOf = (take) => Float64Array.from(new Int8Array(Buffer.from(lv.takes[take], 'base64')));
  const words = Object.fromEntries(fx.takes.map((t) => [t.id, t.words.map((w) => ({ text: tokensOf(w.w).join(' '), start: w.s, end: w.e }))]));
  const story = chooseStory(scriptLines({ scenes: fx.scenes }), fx.takes.map((t) => ({ id: t.id, words: words[t.id].flatMap((w) => tokensOf(w.text).map((tk) => ({ t: tk, s: w.start, e: w.end }))) })));
  // 104's layout: the hook and the last point on his face, the rest over B-roll.
  const modes = Object.fromEntries(fx.scenes.map((s) => [s.id, ['hook', 'access'].includes(s.id) ? 'face' : 'broll']));
  const takes = Object.fromEntries(fx.takes.map((t) => [t.id, { words: words[t.id], offset: lv.offsets[t.id], levels: levelsOf(t.id) }]));
  return (opts) => buildEdit({ plan: story, takes, modeOfScene: (id) => modes[id], sceneOrder: fx.scenes.map((s) => s.id), ...opts });
}

// The edit settings a Setup object gives the planner, as src/content/story-plan.js passes them.
const editOpts = (settings) => ({ speed: settings.aiEdit?.speed ?? 1, pauseScale: settings.aiEdit?.pauseScale ?? 1, gap: settings.aiEdit?.gapSeconds, pointGap: settings.aiEdit?.pointGapSeconds });

/**
 * Setup `after` (with the rule) against `before` (as it is), on review 104: { checked, why?, findings: [what would
 * break] }. Not checked (and nothing found) when 104's takes are not on this computer or cannot be read: the gate
 * then says so, and never stands in the rule's way with an error of its own.
 */
export function goldenGate(before, after, options = {}) {
  const unchecked = (why) => ({ checked: false, why, findings: [] });
  let plan = options.plan;
  let today;
  try {
    if (plan === undefined) plan = golden104({ dir: options.dir });
    if (!plan) return unchecked("review 104's takes are not on this computer");
    today = plan(editOpts(before));
  } catch (err) {
    return unchecked(`review 104 could not be planned as it is (${String(err.message).slice(0, 120)})`);
  }
  let next;
  try {
    next = plan(editOpts(after));
  } catch (err) {
    return { checked: true, findings: [`review 104 could not be planned with it (${String(err.message).slice(0, 120)})`] };
  }
  const findings = [];
  const ids = (e) => e.lines.map((l) => l.id).join(' ');
  if (ids(next) !== ids(today)) findings.push(`review 104 would keep other lines (${next.lines.length} instead of ${today.lines.length})`);
  if (!(next.speed >= SPEED.min && next.speed <= SPEED.max)) findings.push(`his pace would be ${next.speed}x`);
  const tight = next.pieces.slice(0, -1).map((p) => p.gapAfter).filter((g) => g < GATE.minPause);
  if (tight.length) findings.push(`${tight.length} pause(s) between his pieces would be under ${GATE.minPause} s (the tightest ${Math.min(...tight)} s; review 102's rushed pauses were 0.12 s)`);
  if (Math.abs(next.seconds - today.seconds) > today.seconds * GATE.lengthWithin) findings.push(`review 104 would run ${next.seconds.toFixed(1)} s instead of ${today.seconds.toFixed(1)} s`);
  return { checked: true, findings };
}
