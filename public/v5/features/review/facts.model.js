// "Facts you said": what the app answered (GET or POST .../said-facts) as the rows of the block. Pure.
import { fmt } from '../../strings/en.js';
import { FACTS as T } from '../../strings/en.facts.js';

const webLink = (url) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(url ?? '')) ? String(url) : null);
const pageOf = (page) => (page ? Object.freeze({ url: webLink(page.url), title: String(page.title || page.url) }) : null);
const TONE = Object.freeze({ on: 'ok', not: 'warn' });

function summaryOf(found, total) {
  if (found < total) return fmt(T.some, { found, total });
  return total === 1 ? T.one : fmt(T.all, { total });
}

/** The answer in the folded line: what is not on a page first, then what nobody looked at. */
function shortOf(rows) {
  const count = (test) => rows.filter(test).length;
  const not = count((r) => r.state === 'not');
  const left = count((r) => r.state !== 'on' && r.state !== 'not');
  return not ? fmt(T.short.not, { n: not }) : left ? fmt(T.short.look, { n: left }) : T.short.on;
}

/** { rows, page: the page read last | null, offer: a page he may have read | null, summary } */
export function factsModel(answer) {
  const facts = answer?.facts ?? [];
  // The page is named once, above the rows. A cutting names its own page only when the sentences come from more than one.
  const many = new Set([answer?.page, ...facts.map((f) => f.page)].filter(Boolean).map((p) => p.url || p.title)).size > 1;
  const rows = facts.map((f) => Object.freeze({
    said: String(f.said), sentence: String(f.sentence), state: f.state ?? '', word: T.state[f.state] ?? '', tone: TONE[f.state] ?? '', quote: f.quote ?? '', from: many ? pageOf(f.page) : null,
  }));
  const page = pageOf(answer?.page);
  const summary = page && rows.length ? summaryOf(rows.filter((r) => r.state === 'on').length, rows.length) : '';
  // short = the folded line; needs = a fact is not on the page, so the line opens by itself.
  return Object.freeze({ rows: Object.freeze(rows), page, offer: pageOf(answer?.offer), summary, short: shortOf(rows), needs: rows.some((r) => r.state === 'not') });
}
