// "What it claims" on Check: every claim of the script, what kind it is, what the app found on its page, and the page. Pure. For reading only:
// his ticks stay in the Approve box. The server's reasons are turned into the app's own words, never printed.
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { SOURCES } from '../../strings/en.sources.js';
import { sourcesOf } from './sources.model.js';
import { day } from './seen.model.js';

const T = CHECK_POST.claims;
const freeze = Object.freeze;
const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });
const listOf = (items) => items.join(', ');
const own = (table, key, other) => (Object.hasOwn(table, key ?? '') ? table[key] : other);

const claimsIn = (d) => d?.version?.package?.claims ?? [];

/** How many claims this video makes: 0 = no list. Only for a finished video, as the Sources box. */
export const claimCount = (d) => (d?.render ? claimsIn(d).length : 0);

/** The pages of the video by their id: { title, url, meta: "Still there, checked 12 Dec" }. */
function pagesOf(d, now) {
  const dates = new Map((d.sourceChecks ?? []).map((c) => [c.sourceId, day(c.checkedAt, now)]));
  return new Map(sourcesOf(d).map((s) => {
    const date = dates.get(s.id);
    return [s.id, freeze({ title: s.title, url: s.url, meta: date && s.word !== SOURCES.status.none ? fmt(T.pageChecked, { word: s.word, date }) : s.word })];
  }));
}

/** The sentences of the pages for one claim, each with its page: what the app found, and what he has to compare himself. */
function proofsOf(row, pages) {
  const proof = (lead, quote, sourceId) => freeze({ lead, quote: quote || null, page: pages.get(sourceId) ?? null, sourceId });
  return freeze([
    ...(row.quote ? [proof(T.says, row.quote, row.sourceId)] : []),
    ...(row.review ?? []).map((x) => proof(fmt(T.reviewSays, { text: x.text }), x.quote, x.sourceId)),
    ...(row.elsewhere ?? []).map((x) => proof(fmt(T.elsewhere, { text: x.text }), null, x.sourceId)),
  ]);
}

/** What is not simply found: missing, not checked, worked out, said in words, and a page that gives another date. */
function notesOf(row, dates) {
  return freeze([
    ...(row.missing?.length ? [fmt(T.missing, { list: listOf(row.missing) })] : []),
    ...uncheckedLines(row.unchecked ?? []),
    ...dates.flatMap((x) => x.sources.map((s) => fmt(T.otherDate, { said: x.said, publisher: s.publisher, date: s.date }))),
    ...(row.worked ?? []).map((x) => fmt(T.worked, { how: x.how })),
    ...(row.notes?.length ? [fmt(T.spoken, { list: listOf(row.notes.map((x) => x.text)) })] : []),
  ]);
}

// The reasons of the server (src/scripting/fact-proof.js) in the app's own words.
const WHY = freeze({
  'no source is linked to it': T.why.noPage,
  'no captured page': T.why.notSaved,
  'only the first part of its page is saved': T.why.firstPart,
  'the site blocks automated reading': T.why.blocked,
  'its page text is not saved': T.why.noWords,
});

/** One line for each reason, with every number it holds back. */
function uncheckedLines(items) {
  const whys = [...new Set(items.map((x) => own(WHY, x.why, T.why.other)))];
  return whys.map((why) => fmt(T.unchecked, { why, list: listOf(items.filter((x) => own(WHY, x.why, T.why.other) === why).map((x) => x.text)) }));
}

const LOOK = freeze(['partial', 'review', 'unchecked']); // he has to look himself; in this order at the top of the list
const NOTHING = freeze(['nothing_to_check', 'advice']);

function wordOf(status, row) {
  if (status === 'partial') return many(row.missing.length, T.word.partial);
  // every figure is right, but none stands on a page as it is said
  if (status === 'quoted' && !row.found?.length && !row.elsewhere?.length) return T.word.worked;
  return T.word[status];
}

function claimRow(claim, { row, dates, pages }) {
  const known = row && Object.hasOwn(T.word, row.status) ? row : { status: 'unchecked' };
  const advice = claim.type === 'advice';
  const status = advice ? 'advice' : dates.length && known.status === 'quoted' ? 'review' : known.status;
  const proofs = advice ? freeze([]) : proofsOf(known, pages);
  const shown = new Set(proofs.map((p) => p.sourceId));
  return freeze({
    id: String(claim.id),
    text: String(claim.text ?? ''),
    kind: own(T.kinds, claim.type, T.kindOther),
    status,
    word: wordOf(status, known),
    tone: status === 'quoted' ? 'ok' : LOOK.includes(status) ? 'warn' : '',
    notes: advice ? freeze([]) : notesOf(known, dates),
    proofs,
    pages: freeze((claim.sourceIds ?? []).filter((id) => !shown.has(id) && pages.has(id)).map((id) => pages.get(id))),
  });
}

/** Quote cards whose words are not on their page as they stand there. */
const quoteLines = (quotes) => (quotes ?? []).filter((q) => Object.hasOwn(T.quotes, q.status)).map((q) => fmt(T.quotes[q.status], { n: q.point, publisher: q.publisher }));

/**
 * answer = GET …/storyboard, d = the page's own GET /api/content/:id. { changed: true } when the answer is about a newer script, else
 * { changed: false, summary, rows, quotes }: the claims he has to look at come first, the rest in the order of the script.
 */
export function claimsModel(answer, d, { now = Date.now() } = {}) {
  if (answer?.versionId !== d?.version?.id) return freeze({ changed: true });
  const facts = answer.facts ?? {};
  const byId = new Map((facts.claims ?? []).map((row) => [row.claimId, row]));
  const pages = pagesOf(d, now);
  const all = claimsIn(d).map((claim) => claimRow(claim, { row: byId.get(claim.id), dates: (facts.dates ?? []).filter((x) => x.claimId === claim.id), pages }));
  const count = (list) => all.filter((r) => list.includes(r.status)).length;
  const parts = [[count(LOOK), T.sum.look], [count(['quoted']), T.sum.found], [count(NOTHING), T.sum.nothing]].filter(([n]) => n > 0).map(([n, text]) => fmt(text, { n }));
  return freeze({
    changed: false,
    summary: `${listOf(parts)}.`,
    rows: freeze([...LOOK.flatMap((status) => all.filter((r) => r.status === status)), ...all.filter((r) => !LOOK.includes(r.status))]),
    quotes: freeze(quoteLines(facts.quotes)),
  });
}
