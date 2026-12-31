// Settings, "Old files and disk room": the pure side of the films of posted videos. What the app answered is read strictly,
// the ticks are his own (nothing is ticked at the start), and the question is made from the list the app last reported,
// never from the screen. The app checks every rule again before anything goes. Pure: no DOM, no network.
import { films as W } from '../../strings/en.films.js';
import { countOf, fill, isObject, isoOf, plural, sizeText } from './ops.text.model.js';
import { ownFile } from '../../core/own-path.js';
import { watchable } from '../../core/watch-links.js';

export const OLD_DAYS = 30;
export const NO_FILM_PICKS = Object.freeze({ open: false, sort: 'old', ticked: Object.freeze([]) });

const rowOf = (r) => (isObject(r) && typeof r.id === 'string' && r.id && countOf(r.bytes) !== null && countOf(r.files) > 0 && isoOf(r.postedAt)
  ? Object.freeze({
    id: r.id, title: typeof r.title === 'string' ? r.title : '', lang: r.lang === 'hi-Latn' ? 'hi-Latn' : '', coverUrl: ownFile(r.coverUrl) ? r.coverUrl : null,
    postedAt: r.postedAt, links: Object.freeze(watchable(r.links)), files: r.files, bytes: r.bytes, copies: countOf(r.copies) ?? 0, copyBytes: countOf(r.copyBytes) ?? 0,
  })
  : null);

/** GET /api/films -> { rows, later: { count, bytes } }, or null (a damaged answer is a failed read). */
export function readFilms(answer) {
  if (!isObject(answer) || !Array.isArray(answer.rows) || !isObject(answer.later)) return null;
  const rows = answer.rows.map(rowOf).filter(Boolean);
  return Object.freeze({ rows: Object.freeze(rows), later: Object.freeze({ count: countOf(answer.later.count) ?? 0, bytes: countOf(answer.later.bytes) ?? 0 }) });
}

const total = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
const olderThan = (rows, days, now) => rows.filter((r) => now - Date.parse(r.postedAt) > days * 86_400_000);
export const oldIds = (data, now) => olderThan(data?.rows ?? [], OLD_DAYS, now).map((r) => r.id);

/** The list as it is shown: rows in the chosen order with their ticks, and what is ticked. */
export function filmsModel(data, picks = NO_FILM_PICKS) {
  const ticked = new Set(picks.ticked);
  const order = picks.sort === 'big' ? (a, b) => b.bytes - a.bytes : (a, b) => Date.parse(a.postedAt) - Date.parse(b.postedAt);
  const rows = data.rows.toSorted(order).map((r) => Object.freeze({ ...r, ticked: ticked.has(r.id) }));
  const mine = rows.filter((r) => r.ticked);
  const copies = rows.filter((r) => r.copies > 0);
  return Object.freeze({
    open: picks.open === true, sort: picks.sort === 'big' ? 'big' : 'old', rows: Object.freeze(rows), later: data.later,
    bytes: total(rows, 'bytes') + data.later.bytes,
    ticked: Object.freeze({ count: mine.length, bytes: total(mine, 'bytes') }),
    copies: Object.freeze({ count: total(copies, 'copies'), bytes: total(copies, 'copyBytes') }),
  });
}

/** What a press would name: the ticked videos that are on the list, or every video that has a Facebook copy. */
export function filmsTarget(what, data, picks = NO_FILM_PICKS) {
  const ticked = new Set(picks.ticked);
  const rows = (data?.rows ?? []).filter((r) => (what === 'copies' ? r.copies > 0 : ticked.has(r.id)));
  return Object.freeze({ what: what === 'copies' ? 'copies' : 'films', ids: Object.freeze(rows.map((r) => r.id)) });
}

/** The plan of one press (ops.model.js planOf): the question with its number and size, and the request; null when nothing fits. */
export function filmsPlan(target, data) {
  const ids = new Set(target?.ids ?? []);
  const rows = (data?.rows ?? []).filter((r) => ids.has(r.id));
  const copies = target?.what === 'copies';
  const count = total(rows, copies ? 'copies' : 'files');
  if (!count) return null;
  const size = sizeText(total(rows, copies ? 'copyBytes' : 'bytes'));
  return {
    part: 'cleanup', title: plural(count, copies ? W.ask.copies : W.ask.files, { size }), scope: '', effect: copies ? W.ask.copiesSay : W.ask.filesSay,
    confirmLabel: W.ask.yes, cancelLabel: W.ask.no, danger: true,
    phoneToo: true, // his paired phone may ask for this one (src/web/api-films.js)
    place: 'films',
    request: Object.freeze({ method: 'POST', path: '/api/films/delete', body: Object.freeze({ ids: Object.freeze(rows.map((r) => r.id)), what: copies ? 'copies' : 'films', files: count }) }),
    reread: ['films'],
  };
}

/** What came of a press, from the app's answer: { tone, text }. `what` = what he pressed for: 'films' or 'copies'. */
export function filmsOutcome(answer, what = 'films') {
  const files = countOf(answer?.files);
  const bytes = countOf(answer?.bytes);
  if (files === null || bytes === null) return Object.freeze({ tone: 'info', text: W.done.unclear });
  const held = countOf(answer.held) ?? 0;
  const stayed = countOf(answer.stayed) ?? 0;
  const text = [
    files ? plural(files, what === 'copies' ? W.done.copies : W.done.freed, { size: sizeText(bytes) }) : W.done.nothing,
    held ? plural(held, W.done.held) : '',
    stayed ? plural(stayed, W.done.stayed) : '',
  ].filter(Boolean).join(' ');
  return Object.freeze({ tone: held || stayed || !files ? 'info' : 'ok', text });
}

/** A sentence with a size in it: the number and its unit stay on one line. */
export const sizeLine = (template, bytes) => fill(template, { size: sizeText(bytes).replace(' ', '\u00a0') });
