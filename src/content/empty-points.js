// A point of his recording with nothing left to say. Where the points of a recording begin is the app's own doing: to him it is one text, and any sentence of
// it can go but the last one of the video. When the last sentence of a point is out, the point leaves the video without a word to him.
// In his draft it stays, all its sentences left out: Undo and "Put back" find them where they were, with everything that stands on them. The version that is
// saved (edit-drafts.js) and what a section preview is made of (editor-window-preview.js) do not have it. Its sentences stand, left out, in the point
// before it (those from before the first point that still speaks stand in that one), so they can still come back at their place in the text.
// Pure: a new package, or the one given when there is nothing to do.
import { sentences } from '../edit/lines.js';
import { autoCue } from './delivery.js';
import { restampApproval } from './plan-approval.js';
import { isRecordingOrigin } from './recording-origin.js';
import { hooksOf, roleAt } from './recording-package.js';
import { LINES_ENGINE, isLeftOut } from './story-plan.js';

const isTitle = (scene) => scene.visual.type === 'title';
/** A narration that ends as a sentence, so that the next one starts a new one. */
export const ended = (text) => (/[.?!]$/.test(text) ? text : `${text}.`);

/** Of each point, whether every sentence of it was left out. */
const emptyPoints = ({ scenes, takePlan }) => scenes.map((s) => {
  const mine = takePlan.lines.filter((l) => l.sceneId === s.id);
  return mine.length > 0 && mine.every((l) => l.status !== 'kept' && isLeftOut(l.decision));
});

/** The points that stay, in order: { into, from: the points whose sentences it holds now, itself among them }. */
function groupsOf(scenes, empty) {
  const opening = empty.indexOf(false);
  const home = empty.map((_, i) => Math.max(opening, empty.lastIndexOf(false, i)));
  return scenes.flatMap((into, i) => (empty[i] ? [] : [{ into, from: scenes.filter((_, k) => home[k] === i) }]));
}

/** One point that stays. The first one is the opening of the video, under the title the video opens with; the last one closes it. */
function pointOf({ into, from }, i, groups, opening) {
  const role = roleAt(i, groups.length);
  const visual = i === 0 && isTitle(into) && isTitle(opening) ? opening.visual : into.visual;
  if (from.length === 1) return { ...into, role, visual };
  const narration = from.map((s) => ended(s.narration)).join(' ');
  return { ...into, role, visual, narration, ...(into.delivery ? { delivery: { ...into.delivery, cue: autoCue(narration) } } : {}) };
}

/** The entries of a list that are about a sentence, with its new name. */
const renamedBy = (lineAt) => (list) => list.map((x) => ({ ...x, lineId: lineAt(x.lineId), ...(x.like ? { like: lineAt(x.like) } : {}) }));

/** Where a point and a sentence stand now. A sentence's id is its place, "point:sentence" (src/edit/lines.js). */
function placesOf(groups) {
  const at = new Map(groups.flatMap(({ into, from }) => from.map((s, k) => [s.id, { id: into.id, before: from.slice(0, k).reduce((n, x) => n + sentences(ended(x.narration)).length, 0) }])));
  const lineAt = (id) => {
    const colon = id.lastIndexOf(':');
    const to = at.get(id.slice(0, colon));
    return to ? `${to.id}:${to.before + Number(id.slice(colon + 1))}` : id; // a note about a point that is long gone stays as it is
  };
  const stays = new Set(groups.map((g) => g.into.id));
  return {
    lineAt,
    pointAt: (id) => at.get(id)?.id ?? id,
    /** The entries of a list that are about a point which is still there. */
    staying: (list) => list.filter((x) => stays.has(x.sceneId)),
    renamed: renamedBy(lineAt),
  };
}

/** `of` with the named lists changed, those it has. */
const withLists = (of, change) => ({ ...of, ...Object.fromEntries(Object.entries(change).flatMap(([key, to]) => (of[key] ? [[key, to(of[key])]] : []))) });

const planOf = (plan, { lineAt, pointAt, staying, renamed }) => withLists(plan, {
  points: staying,
  lines: (list) => list.map((l) => ({ ...l, id: lineAt(l.id), sceneId: pointAt(l.sceneId) })),
  lineChoices: renamed, leftOut: renamed, marks: renamed, cuts: renamed,
  tellings: (groups) => groups.map(renamed),
  short: (s) => withLists(s, { out: renamed, cut: renamed }),
  pieces: (list) => list.map((p) => ({ ...p, lineIds: p.lineIds.map(lineAt) })),
});

/** His captions and effects stay on their sentences, out with them and back with them; how a card of a point moves goes with the point. */
function settingsOf(settings, { pointAt, staying, renamed }) {
  const anchored = (list) => list.map((x) => (x.anchor ? { ...x, anchor: { ...x.anchor, sceneId: pointAt(x.anchor.sceneId) } } : x));
  return withLists(settings, { effects: anchored, transforms: staying, captions: (c) => withLists(c, { cues: anchored, lines: renamed }) });
}

/** The package with every sentence under its new name, `lineAt(id)`, wherever one is named. The points stay as they are. */
export function withLineNames(pkg, lineAt) {
  const places = { lineAt, pointAt: (id) => id, staying: (list) => list, renamed: renamedBy(lineAt) };
  return { ...pkg, takePlan: planOf(pkg.takePlan, places), ...(pkg.editSettings ? { editSettings: settingsOf(pkg.editSettings, places) } : {}) };
}

/** The package with its points as `groups` say. What belongs to a point and to none of its sentences goes with it. */
function folded(pkg, groups) {
  const places = placesOf(groups);
  const scenes = groups.map((g, i) => pointOf(g, i, groups, pkg.scenes[0]));
  const claimed = new Set(scenes.flatMap((s) => s.claimIds ?? []));
  const { staying } = places;
  return {
    ...pkg, scenes,
    claims: pkg.claims.filter((c) => claimed.has(c.id)),
    takePlan: planOf(pkg.takePlan, places),
    ...withLists({ editSettings: pkg.editSettings, storyboard: pkg.storyboard, sourceCards: pkg.sourceCards, editNotes: pkg.editNotes }, {
      editSettings: (s) => settingsOf(s, places), storyboard: (s) => ({ ...s, scenes: staying(s.scenes) }), sourceCards: staying, editNotes: staying,
    }),
    ...(pkg.coldOpen && !staying([pkg.coldOpen]).length ? { coldOpen: null } : {}),
  };
}

/** Whether the picture plan shows something on this point besides his face. */
export const hasShot = (pkg, scene) => Boolean(scene.broll) || scene.shot === 'cutaway' || !isTitle(scene)
  || (pkg.storyboard?.scenes ?? []).some((s) => s.sceneId === scene.id && s.kind !== 'face');

/** The approval of the picture plan: it covers the points that are left, unless one of its shots went away with a point. */
function withApproval(pkg, next, gone) {
  if (!pkg.storyboard?.approvedAt) return next;
  if (!gone.some((s) => hasShot(pkg, s))) return restampApproval(pkg, next);
  return pkg.storyboard.approvedHash ? next : { ...next, storyboard: { ...next.storyboard, approvedAt: null } };
}

/** The hook of a recording is the first thing he says: when that sentence went, the next one is. A hook that never was a sentence of his stays. */
function withHook(pkg) {
  const lines = pkg.scenes.flatMap((s) => pkg.takePlan.lines.filter((l) => l.sceneId === s.id));
  const first = lines.find((l) => l.status === 'kept');
  const hook = pkg.hooks[pkg.recommendedHook]?.text ?? '';
  if (!first || first.text.startsWith(hook) || !lines.some((l) => l.text.startsWith(hook))) return pkg;
  return { ...pkg, hooks: hooksOf(first.text), recommendedHook: 0 };
}

/** The package of a recording as it is made into a video: no point without a sentence, and it opens with what he says first. Any other video as it is. */
export function withoutEmptyPoints(pkg) {
  if (!isRecordingOrigin(pkg) || pkg.takePlan?.engine !== LINES_ENGINE) return pkg;
  const empty = emptyPoints(pkg);
  if (!empty.includes(true) || !empty.includes(false)) return withHook(pkg);
  return withHook(withApproval(pkg, folded(pkg, groupsOf(pkg.scenes, empty)), pkg.scenes.filter((_, i) => empty[i])));
}
