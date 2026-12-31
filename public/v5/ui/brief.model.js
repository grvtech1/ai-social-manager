// App v5: GET /api/brief (src/planning/brief.js) as the sheet draws it. Pure. The server's text also goes to the phone and
// names places of the older looks, so its addresses and those names are changed here to the ones this look has.
import { placeNames } from '../core/place-names.js';

const at = (href, go) => Object.freeze({ href, go });
const PLACES = new Map([
  ['#/analytics', at('#/results', 'results')],
  ['#/research', at('#/ideas', 'ideas')],
  ['#/studio', at('#/videos', 'videos')],
  ['#/home', at('#/results?due=1', 'results')], // its one use is "numbers not in yet": Results opens with the form for them
  ['#/community', at('#/comments', 'comments')],
  ['#/setup', at('#/settings/rules?field=community.fetchComments', 'rules')],
]);
const LEARNED = at('#/learned', 'learned'); // the learning point: experiments and rules

// Two wordings place-names.js does not cover: the older name of Comments, and a refresh button this Home does not have.
const WORDS = [
  [/: Community\.$/, ': Comments.'],
  [/; pull now on Home via ⟳\.$/, '.'],
];
const inThisLook = (line) => WORDS.reduce((text, [old, now]) => text.replace(old, now), placeNames(String(line)));

function point(s) {
  const to = (s.key === 'learn' && s.href === '#/analytics' ? LEARNED : PLACES.get(s.href)) ?? null;
  return Object.freeze({ key: String(s.key), title: String(s.title ?? ''), lines: Object.freeze(s.lines.map(inThisLook)), href: to?.href ?? null, go: to?.go ?? null });
}

/** -> { date, points: [{ key, title, lines, href, go }], failed: how many parts the server could not make }. */
export function briefModel(answer) {
  const sections = Array.isArray(answer?.sections) ? answer.sections : [];
  return Object.freeze({
    date: typeof answer?.date === 'string' ? answer.date : '',
    points: Object.freeze(sections.filter((s) => Array.isArray(s?.lines) && s.lines.length).map(point)),
    failed: Array.isArray(answer?.problems) ? answer.problems.length : 0,
  });
}
