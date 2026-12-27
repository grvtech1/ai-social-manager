// Pure: moves an Edit draft (project + undo log) onto a version that another screen saved, when the two changed different
// things. What another screen changed and Edit never touched goes into the draft, the base and every step of the log, so
// Undo and Redo never bring the old value back. When in doubt it is a conflict: a wrong merge is worse than a Reset.
// Nothing here reads or writes; draft-follow.js does.
import { createEditProject } from './edit-project.js';
import { AppError } from '../core/errors.js';
import { canonicalJson } from '../core/util.js';

// Absent and null are not the same here (coldOpen: absent = automatic, null = off).
const text = (value) => (value === undefined ? '' : canonicalJson(value));
const same = (a, b) => text(a) === text(b);
const keysOf = (...objects) => [...new Set(objects.flatMap((o) => Object.keys(o ?? {})))];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
/** `o` with the keys `keys` as `from` has them (a key `from` lacks is removed). */
const take = (o, keys, from) => ({ ...Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))), ...pick(from, keys) });

const PACE = ['speed', 'pauseScale', 'pauseScales'];
const APPROVAL = ['approvedAt', 'approvedHash', 'approvedScenes', 'over', 'waiting'];
/** Fields of one line that only make sense together: its words, and its picture. Every other field stands alone. */
const PICTURE = ['visual', 'broll', 'layout', 'shot'];
const LINE_GROUPS = [['narration', 'delivery', 'beats', 'claimIds'], PICTURE];
const NAMES = {
  topic: 'the title', scenes: 'the line order', takePlan: 'your takes and cuts', presenter: 'your picture settings',
  platforms: 'the text for posting', disclosures: 'the text for posting', voice: 'the voice', cardStyle: 'the card colour',
  coldOpen: 'the opening', storyboard: 'the picture plan',
};
const SETTING_NAMES = {
  captions: 'the captions', captionOverride: 'the captions', music: 'the music', sfx: 'the sound effects', mix: 'the sound levels',
  inserts: 'what stands over your words', effects: 'the effects', transforms: 'the motion cards',
};
const OTHER = 'this video';

const ids = (pkg) => pkg.scenes.map((s) => s.id);
const lineName = (pkg, sceneId) => `line ${ids(pkg).indexOf(sceneId) + 1}`;
const sceneOf = (pkg, id) => pkg.scenes.find((s) => s.id === id);

// A unit is one thing taken from one side as a whole: { name, get(pkg), set(pkg, next), yields }. `yields` = it is never
// a conflict: a state of the draft that changed it keeps its own.
const unit = (name, keys) => ({ name, get: (p) => pick(p, keys), set: (p, next) => take(p, keys, next) });

function settingUnit(key) {
  const set = (p, next) => {
    const settings = take(p.editSettings ?? {}, [key], next.editSettings ?? {});
    const none = !Object.keys(settings).length && (next.editSettings === undefined || p.editSettings === undefined);
    return none ? take(p, ['editSettings'], {}) : { ...p, editSettings: settings };
  };
  return { name: SETTING_NAMES[key] ?? OTHER, get: (p) => pick(p.editSettings, [key]), set };
}

const planUnit = (keys) => ({
  name: NAMES.takePlan,
  get: (p) => pick(p.takePlan, keys),
  set: (p, next) => ({ ...p, takePlan: take(p.takePlan, keys, next.takePlan) }),
});

function lineUnit(base, sceneId, keys) {
  const change = (p, next) => ({ ...p, scenes: p.scenes.map((s) => (s.id === sceneId ? take(s, keys, sceneOf(next, sceneId)) : s)) });
  return { name: lineName(base, sceneId), get: (p) => (sceneOf(p, sceneId) ? pick(sceneOf(p, sceneId), keys) : 'gone'), set: change };
}

/** The storyboard's note on one line. */
function noteUnit(base, sceneId) {
  const of = (p) => p.storyboard.scenes.find((s) => s.sceneId === sceneId);
  const change = (p, next) => ({ ...p, storyboard: { ...p.storyboard, scenes: p.storyboard.scenes.map((s) => (s.sceneId === sceneId ? of(next) : s)) } });
  return { name: lineName(base, sceneId), get: (p) => of(p) ?? 'gone', set: change };
}

const boardUnit = (keys, extra = {}) => ({
  name: NAMES.storyboard,
  get: (p) => pick(p.storyboard, keys),
  set: (p, next) => ({ ...p, storyboard: take(p.storyboard, keys, next.storyboard) }),
  ...extra,
});

/** How a key that both sides touched is taken apart; null = it stays one thing. */
const SPLIT = {
  editSettings: (all) => keysOf(...all.map((p) => p.editSettings)).map(settingUnit),
  takePlan: (all) => {
    if (!all.every((p) => p.takePlan)) return null;
    const rest = keysOf(...all.map((p) => p.takePlan)).filter((k) => !PACE.includes(k));
    return [planUnit(['speed']), planUnit(['pauseScale', 'pauseScales']), planUnit(rest)];
  },
  scenes: (all, base, next) => {
    if (!same(ids(base), ids(next))) return null;
    const grouped = LINE_GROUPS.flat();
    const alone = keysOf(...base.scenes, ...next.scenes).filter((k) => !grouped.includes(k)).map((k) => [k]);
    return ids(base).flatMap((id) => [...LINE_GROUPS, ...alone].map((keys) => lineUnit(base, id, keys)));
  },
  storyboard: (all, base, next) => {
    const noted = (p) => p.storyboard.scenes.map((s) => s.sceneId);
    if (!all.every((p) => p.storyboard) || !same(noted(base), noted(next))) return null;
    const rest = keysOf(...all.map((p) => p.storyboard)).filter((k) => k !== 'scenes' && !APPROVAL.includes(k));
    // Edit only ever takes an OK back, so a step that did keeps that, whatever the other screen says about the OK.
    return [boardUnit(rest), boardUnit(APPROVAL, { yields: true }), ...noted(base).map((id) => noteUnit(base, id))];
  },
};

function unitsOf(key, base, next, states) {
  const whole = unit(NAMES[key] ?? OTHER, [key]);
  if (key !== 'editSettings' && states.every((p) => same(p[key], base[key]))) return [whole];
  return SPLIT[key]?.([base, next, ...states], base, next) ?? [whole];
}

// Facts that depend on each other. Each: what it is (get) and what to call it when another screen changed it.
const changedLines = (base, next) => {
  if (!same(ids(base), ids(next))) return [NAMES.scenes];
  return ids(base).filter((id) => sceneOf(base, id).narration !== sceneOf(next, id).narration).map((id) => lineName(base, id));
};
const WORDS = { get: (p) => p.scenes.map((s) => [s.id, s.narration]), names: changedLines };
const CUTTING = {
  get: (p) => (p.takePlan ? take(p.takePlan, PACE, {}) : undefined),
  names: () => [NAMES.takePlan],
};
const VOICE = { get: (p) => p.voice, names: () => [NAMES.voice] };
const ANCHORS = ['inserts', 'effects', 'captionOverride'];
/** Everything that sits on his words or on the times of them. */
const anchored = (p) => [...ANCHORS.map((k) => p.editSettings?.[k] ?? null), p.editSettings?.captions?.cues ?? null, p.editSettings?.captions?.lines ?? null];
const ON_WORDS = {
  get: anchored,
  names: (base, next) => keysOf(base.editSettings, next.editSettings)
    .filter((k) => [...ANCHORS, 'captions'].includes(k) && !same(base.editSettings?.[k], next.editSettings?.[k]))
    .map((k) => SETTING_NAMES[k]),
};
// The lines about AI media live in the text for posting.
const POSTS = { get: (p) => p.platforms, names: () => [NAMES.platforms] };
const LABELS = { get: (p) => p.disclosures, names: () => [NAMES.disclosures] };
// Caption times typed as seconds: a change of pace moves the speech under them.
const PACES = { get: (p) => pick(p.takePlan, PACE), names: () => ['the pace'] };
const FIXED_TIMES = {
  get: (p) => [p.editSettings?.captionOverride ?? null, (p.editSettings?.captions?.cues ?? []).filter((c) => !c.anchor)],
  names: () => [SETTING_NAMES.captions],
};
const PAIRS = [[WORDS, CUTTING], [WORDS, VOICE], [WORDS, ON_WORDS], [CUTTING, ON_WORDS], [PACES, FIXED_TIMES], [POSTS, LABELS]];

/** One side changed one fact of a pair outside, and Edit (now or in any step) the other. */
function pairConflicts(base, next, states) {
  const outside = (fact) => !same(fact.get(base), fact.get(next));
  const inside = (fact) => states.some((p) => !same(fact.get(p), fact.get(base)));
  return PAIRS.flatMap(([a, b]) => [[a, b], [b, a]])
    .filter(([there, here]) => outside(there) && inside(here))
    .flatMap(([there]) => there.names(base, next));
}

/** A line Edit copied or split carries the old picture and words of the line it came from: nothing about lines may move. */
function copyConflicts(base, next, states) {
  const known = new Set(ids(base));
  if (!states.some((p) => ids(p).some((id) => !known.has(id)))) return [];
  const names = [];
  if (!same(base.scenes, next.scenes)) names.push(...(same(ids(base), ids(next)) ? ids(base).filter((id) => !same(sceneOf(base, id), sceneOf(next, id))).map((id) => lineName(base, id)) : [NAMES.scenes]));
  if (!same(base.disclosures, next.disclosures)) names.push(NAMES.disclosures);
  return names;
}

/** What a step of Edit can name and another screen swapped for something else: lines with a new picture, and 'voice'. */
const replacedBy = (base, next) => [
  ...ids(base).filter((id) => sceneOf(next, id) && !same(pick(sceneOf(base, id), PICTURE), pick(sceneOf(next, id), PICTURE))),
  ...(same(base.voice, next.voice) ? [] : ['voice']),
];

/** What an OK of the picture plan is about. */
const approvable = (pkg) => [pkg.scenes.map((s) => [s.id, s.narration, pick(s, PICTURE)]), pkg.cardStyle ?? null, pkg.editSettings?.transforms ?? null];

/** What in the package points at a line that is not in it, as [field, line id]. */
function dangling(pkg) {
  const lists = {
    storyboard: pkg.storyboard?.scenes, sources: pkg.sourceCards, transforms: pkg.editSettings?.transforms, effects: pkg.editSettings?.effects,
    points: pkg.takePlan?.points, lines: pkg.takePlan?.lines,
  };
  const pointed = [['coldOpen', pkg.coldOpen?.sceneId], ...Object.entries(lists).flatMap(([field, list]) => (list ?? []).map((x) => [field, x.sceneId]))];
  const known = new Set(ids(pkg));
  return pointed.filter(([, id]) => id && !known.has(id));
}

/** The app's own check of one merged package, once per different package; null = it does not fit. */
function checker() {
  const seen = new Map();
  return (pkg) => {
    const key = canonicalJson(pkg);
    if (!seen.has(key)) {
      try {
        seen.set(key, createEditProject(pkg));
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        seen.set(key, null);
      }
    }
    return seen.get(key);
  };
}

/** Names once each; with a line named, "your takes and cuts" says nothing more. */
function tidy(names) {
  const once = [...new Set(names)];
  return once.some((n) => /^line \d/.test(n)) ? once.filter((n) => n !== NAMES.takePlan) : once;
}

/**
 * The draft on the new version. `entries` is the undo log; all projects are { package, notices? }.
 * Returns { project, base, entries, keys, moved, replaced, clean } or { conflict: [what both changed] }.
 * `keys`: what another screen changed. `moved`: it changed what Edit's steps count with (lines, words, cuts, what sits on
 * them), so a page opened before must read the draft again. `replaced`: line ids with another picture now, and 'voice': the
 * same for a step that names one of them. `clean`: the draft had no change of its own.
 */
export function carry(baseProject, draftProject, entries, newBaseProject) {
  const base = baseProject.package;
  const next = newBaseProject.package;
  const keys = keysOf(base, next).filter((k) => !same(base[k], next[k])).sort();
  const moved = [WORDS, CUTTING, ON_WORDS].some((fact) => !same(fact.get(base), fact.get(next)));
  const replaced = replacedBy(base, next);
  const answer = { base: newBaseProject, keys, moved, replaced };
  if (same(draftProject.package, base)) return { ...answer, project: newBaseProject, entries: [], clean: true };

  const states = [draftProject.package, ...entries.flatMap((e) => [e.before.package, e.after.package])];
  const units = keysOf(base, next).flatMap((k) => (same(base[k], next[k]) ? [] : unitsOf(k, base, next, states)))
    .filter((u) => !same(u.get(base), u.get(next)));
  const both = units.filter((u) => !u.yields && states.some((p) => !same(u.get(p), u.get(base)))).map((u) => u.name);
  const conflicts = tidy([...both, ...pairConflicts(base, next, states), ...copyConflicts(base, next, states)]);
  if (conflicts.length) return { conflict: conflicts };

  // Each state takes what it had not changed itself.
  const onto = (pkg) => units.reduce((p, u) => (same(u.get(p), u.get(base)) ? u.set(p, next) : p), pkg);
  // An OK given on the other screen is for the pictures shown there: a state with others has none.
  const newOk = !same(pick(base.storyboard, APPROVAL), pick(next.storyboard, APPROVAL));
  const honest = (pkg) => (newOk && pkg.storyboard?.approvedAt && !same(approvable(pkg), approvable(next))
    ? { ...pkg, storyboard: { ...pkg.storyboard, approvedAt: null } }
    : pkg);
  const check = checker();
  const lost = [];
  const carried = (project) => {
    const merged = honest(onto(project.package));
    const before = new Set(dangling(project.package).map(String));
    lost.push(...dangling(merged).filter((pointer) => !before.has(String(pointer))).map(([, id]) => id));
    return check(merged);
  };
  const project = carried(draftProject);
  const log = entries.map((e) => ({ ...e, before: carried(e.before), after: carried(e.after) }));
  if (lost.length) return { conflict: tidy(lost.map((id) => lineName(base, id))) };
  if (!project || log.some((e) => !e.before || !e.after)) return { conflict: [OTHER] };
  return { ...answer, project, entries: log, clean: false };
}
