// What the app learned: the rules, the diary, "how you judge" and what his results change in the plan. Pure.
import { LEARN as L } from '../../strings/en.learned.js';
import { agoOf, dayText, fill } from './age.js';

const T = L.rules;
const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : null);
// The topic rules rest on a test that sorts some videos wrongly: not offered here until that is mended. One already on can be turned off.
const DOUBTED = /^topic\./;
const settingValue = (value) => (typeof value === 'string' ? own(T.value, value) ?? value : String(value));

function source(rule) {
  const [first] = rule.evidence ?? [];
  if (first?.tag) return fill(T.from.tag, { tag: own(T.tag, first.tag) ?? first.tag, n: first.videos });
  if (first?.check) return fill(T.from.tick, { a: first.leftAsIs, b: first.videos });
  if (first?.experiment) {
    const platforms = [...new Set(rule.evidence.map((e) => own(L.platform, e.platform) ?? e.platform))];
    return fill(T.from.test, { platform: platforms.join(' and ') });
  }
  const why = String(rule.history?.[0]?.why ?? '');
  if (why.startsWith('starter pack')) return T.from.seed;
  return why === 'confirmed directly' ? T.from.self : T.from.app;
}

/** Which setting, and the old and the new value, in words. */
function changeText(rule) {
  const change = rule.change;
  if (!change) return '';
  const name = own(T.setting, change.path) ?? change.path;
  const [from, to] = [settingValue(change.from), settingValue(change.to)];
  if (change.from === change.to) return fill(rule.status === 'confirmed' || rule.kind === 'setting' ? T.changeSame : T.changeLimit, { name, from, to });
  return rule.status === 'confirmed' ? fill(T.changeOff, { name, now: from, to }) : fill(T.changeOn, { name, from, to });
}

function item(rule, now) {
  const changed = rule.status === 'confirmed' || rule.status === 'refuted';
  return {
    key: rule.key, status: rule.status, rev: rule.rev,
    text: own(T.text, rule.key) ?? rule.text,
    changes: Boolean(rule.change),
    from: source(rule),
    gone: rule.withdrawn ? T.gone : '', // the app took this suggestion back: its sentence is no longer true today
    // a rule that changes a setting says the values; the others say what they do
    effect: changeText(rule) || (own(T.effect, rule.kind) ?? ''),
    since: changed && rule.updatedAt ? fill(T.since, { age: agoOf(rule.updatedAt, now) }) : '',
  };
}

export function rulesModel(data, { now = Date.now() } = {}) {
  const rules = (data.rules ?? []).filter((r) => !DOUBTED.test(r.key) || r.status === 'confirmed');
  const of = (status) => rules.filter((r) => r.status === status).map((r) => item(r, now));
  const have = new Set((data.rules ?? []).map((r) => r.key));
  return {
    total: rules.length,
    on: of('confirmed'), off: of('refuted'), expired: of('expired'),
    suggested: [...of('candidate')].sort((a, b) => Number(b.changes) - Number(a.changes)),
    canSeed: (data.catalogue ?? []).some((r) => r.seed && !have.has(r.key)),
  };
}

const STATUS_STAMP = Object.freeze({ supported: 'proved', hypothesis: 'early', refuted: 'no', retired: 'old' });

/** The Monday of the week a time falls in, as a local date. */
function monday(at) {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

/** The learning log, newest week first. */
export function diaryModel(rows) {
  const dated = (rows ?? []).filter((r) => Number.isFinite(Date.parse(r.updated_at))).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const weeks = new Map();
  for (const r of dated) {
    const key = monday(r.updated_at).getTime();
    weeks.set(key, [...(weeks.get(key) ?? []), { title: r.title, text: r.pattern, day: dayText(r.updated_at), stamp: own(STATUS_STAMP, r.status) ?? 'early' }]);
  }
  return [...weeks].map(([start, items]) => ({ week: dayText(new Date(start).toString()), items }));
}

// The page "How you judge" is written by the server about "he": here he reads it, so it says "you".
const SECTIONS = Object.freeze({ 'What his QC ticks say': 'ticks', 'What his feedback keeps naming': 'notes', 'His choices in AI Edit': 'choices' });
const YOU = Object.freeze([
  ['he nearly always fixes it', 'you nearly always fix it'],
  ['The look of his camera clip', 'The look of your camera clip'],
  ['His pace for a video', 'Your pace for a video'],
  ['His pauses for a video', 'Your pauses for a video'],
  ['What he changed by chat', 'What you changed by chat'],
  ['Lines of a script he decided about', 'Lines of a script you decided about'],
  ['Storyboard pictures he changed (what it chose -> what he wanted)', 'Storyboard pictures you changed (what the app chose, then what you wanted)'],
  ['Points of a script he moved', 'Points of a script you moved'],
  ['over his face', 'over your face'],
  ['his face on top', 'your face on top'],
  [' -> ', ' to '],
]);
const inYou = (line) => YOU.reduce((out, [from, to]) => out.replaceAll(from, to), line);

/** The three parts of the page that are about him: { ticks, notes, choices }, each a list of lines. The path on disk is never read. */
export function judgesModel(data) {
  const out = { ticks: [], notes: [], choices: [] };
  let part = null;
  for (const line of String(data?.markdown ?? '').split('\n')) {
    if (line.startsWith('## ')) part = own(SECTIONS, line.slice(3).trim());
    else if (part && line.startsWith('- ')) out[part].push(inYou(line.slice(2)));
  }
  return out;
}

/** What his results steer: the series picked more or less often. First lines are not steered by them. */
export function steerModel(state, { now = Date.now() } = {}) {
  if (!state) return { lines: [], basis: '', moved: 0 };
  const S = L.steer;
  const moved = (state.series ?? []).filter((s) => s.ready && (s.weight >= 1.15 || s.weight <= 0.85));
  return {
    lines: [
      S.noHook,
      ...(moved.length ? moved.map((s) => fill(s.weight > 1 ? S.up : S.down, { name: s.name, n: s.n })) : [S.noSeries]),
    ],
    basis: fill(S.basis, { age: agoOf(state.computedAt, now), n: state.scoredPosts ?? 0 }),
    moved: moved.length,
  };
}
