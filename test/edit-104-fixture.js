// Review 104's real takes planned as the app plans them (shared by the plan tests and the golden snapshot script).
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory } from '../src/edit/choose.js';
import { buildEdit } from '../src/edit/plan.js';

export const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
export const LV = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104-levels.json', import.meta.url), 'utf8'));
const levelsOf = (take) => Float64Array.from(new Int8Array(Buffer.from(LV.takes[take], 'base64')));

/** The story and the takes of review 104, ready for buildEdit. */
export function input104() {
  const lines = scriptLines({ scenes: FX.scenes });
  const words = Object.fromEntries(FX.takes.map((t) => [t.id, t.words.map((w) => ({ text: tokensOf(w.w).join(' '), start: w.s, end: w.e }))]));
  const story = chooseStory(lines, FX.takes.map((t) => ({ id: t.id, words: words[t.id].flatMap((w) => tokensOf(w.text).map((tk) => ({ t: tk, s: w.start, e: w.end }))) })));
  const modes = Object.fromEntries(FX.scenes.map((s) => [s.id, ['hook', 'access'].includes(s.id) ? 'face' : 'broll']));
  const takes = Object.fromEntries(FX.takes.map((t) => [t.id, { words: words[t.id], offset: LV.offsets[t.id], levels: levelsOf(t.id) }]));
  return { story, words, takes, modeOfScene: (id) => modes[id], sceneOrder: FX.scenes.map((s) => s.id) };
}

/** buildEdit of review 104 with `opts` added (speed, speedRanges, ...). */
export function edit104(opts = {}) {
  const { story, takes, modeOfScene, sceneOrder } = input104();
  return buildEdit({ plan: story, takes, modeOfScene, sceneOrder, ...opts });
}
