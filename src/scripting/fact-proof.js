// The facts of a script against their sources (AI Edit plan, stage 1): every factual claim's figures and dates must be
// in its source's own words (the page text saved with the evidence) or worked out from figures that are; dates must
// agree across sources — "the report says 8 Oct, the police say 7 Oct": both are shown and he chooses. The sentence
// that holds the fact is kept as the claim's quote (the storyboard highlights it on the source page). A quote card
// must quote its source word for word.
// A fact is only called missing when every page it cites is saved whole: a page that blocks the reader, or one saved
// only in part, says nothing about what is not in it, so that fact is his to check on the page (18 Oct 2026: six
// videos warned "not in its source" for figures on pages the app had read 6,000 characters of, or not at all).
import { quoteFits, sourceText, textState } from '../research/source-words.js';
import { matchClaim } from './claim-match.js';
import { datesIn, figuresIn, numbersIn, ratesIn, sameFigure, specificFigure, workedOut } from '../research/figures.js';

export { datesIn, numbersIn } from '../research/figures.js';

const sameDay = (a, b) => a.day === b.day && a.month === b.month && (a.year === null || b.year === null || a.year === b.year);
// A launch's day is its day in the US or in India: a story published at 03:00 UTC may be "yesterday" where it happened.
const ZONES_MS = [-8 * 3_600_000, 5.5 * 3_600_000];

/** The sentence of `text` around position i (for a quote to show and highlight). */
function sentenceAt(text, i) {
  const start = Math.max(text.lastIndexOf('. ', i), text.lastIndexOf('\n', i));
  const ends = ['. ', '\n'].map((sep) => text.indexOf(sep, i)).filter((x) => x >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return text.slice(start < 0 ? 0 : start + 1, end).trim().slice(0, 300);
}

/** True when a source was published on a claim's date ("OpenAI launched Dots on 29 September": the story of that day). */
function publishedOn(ev, d) {
  const at = Date.parse(ev?.published_at ?? '');
  if (!Number.isFinite(at)) return false;
  return ZONES_MS.some((shift) => {
    const day = new Date(at + shift);
    return sameDay({ day: day.getUTCDate(), month: day.getUTCMonth(), year: day.getUTCFullYear() }, d);
  });
}

/** Why a cited source cannot show that a fact is missing from it, or null when its whole page text is saved. */
function unreadWhy(src, ev) {
  if (!src?.evidenceId || !ev) return 'no captured page';
  const state = textState(ev);
  if (state === 'cut') return 'only the first part of its page is saved';
  if (state === 'none') return /block/i.test(ev.check_note ?? '') ? 'the site blocks automated reading' : 'its page text is not saved';
  return null;
}

const VERIFIED = new Set(['found', 'elsewhere', 'worked']);
// A figure in a sentence that says something else than the claim (another action, entity, date, scope, a negation) is no proof.
// 'unsupported' stays a find: the page has the figure, its sentence is just not about the claim's words (a table, a list).
// (Another figure or date of the claim that differs from the sentence's is that figure's own business: it is checked on its own.)
const NOT_PROOF = new Set(['different_action', 'different_entity', 'negated', 'scope', 'review']);
const ROUNDS = 4;
const shownFigures = (row) => row.facts.filter((x) => x.fact.kind === 'number' && VERIFIED.has(x.state)).map((x) => x.fact);

/** A claim with the pending figures worked out from figures shown right (the same row when none is). */
function workOut(row, rows, rates) {
  const shared = rows.filter((o) => o !== row && o.claim.sourceIds.some((sid) => row.claim.sourceIds.includes(sid))).flatMap(shownFigures);
  let changed = false;
  const facts = row.facts.map((x) => {
    if (x.state !== 'pending' || x.fact.kind !== 'number') return x;
    const w = workedOut(x.fact, shownFigures(row), { shared, rates });
    if (!w) return x;
    changed = true;
    return { ...x, state: 'worked', how: w.how };
  });
  return changed ? { ...row, facts } : row;
}

/**
 * Each factual claim against its sources' saved text: { claimId, status, found, missing, unchecked, worked, elsewhere,
 * quote, sourceId }. A figure or date is found in a cited source; else found in another source of the video (a
 * specific figure: `elsewhere`); else worked out in one step from figures shown right (`worked`, with how); else
 * `unchecked` when a cited page is not saved whole (with why), or `missing`. status: 'quoted' (every fact shown),
 * 'partial' (some missing), 'review' (none missing, but a figure's sentence says something else than the claim: `review` has
 * { text, why, sourceId, quote }), 'unchecked' (none missing, some not checkable), 'nothing_to_check' (no figures or dates).
 * evidenceById: { [evidenceId]: evidence row (title, summary, excerpt, published_at, check_note) }.
 */
export function claimProof(pkg, evidenceById) {
  const sourceOf = (sid) => pkg.sources.find((s) => s.id === sid);
  const evOf = (sid) => evidenceById[sourceOf(sid)?.evidenceId];
  const read = new Map();
  const pageOf = (sid) => {
    if (!read.has(sid)) {
      const text = sourceText(evOf(sid));
      read.set(sid, { text, figures: figuresIn(text, { spelled: true }), dates: datesIn(text) });
    }
    return read.get(sid);
  };
  // The first place a fact is in the sources whose sentence backs the claim; else the first place whose sentence does not
  // (with why): { sid, at, why? }.
  const locate = (f, sids, claim) => {
    let flagged = null;
    for (const sid of sids) {
      const page = pageOf(sid);
      const hits = f.kind === 'number' ? page.figures.filter((g) => sameFigure(g, f)) : page.dates.filter((x) => sameDay(x, f));
      for (const hit of hits) {
        const m = matchClaim({ claim, excerpt: sentenceAt(page.text, hit.index) });
        if (!NOT_PROOF.has(m.match)) return { sid, at: hit.index };
        flagged ??= { sid, at: hit.index, why: m.why };
      }
      if (f.kind === 'date' && publishedOn(evOf(sid), f)) return { sid, at: -1 };
    }
    return flagged;
  };

  let rows = pkg.claims.filter((c) => c.type !== 'advice').map((c) => {
    const others = pkg.sources.map((s) => s.id).filter((sid) => !c.sourceIds.includes(sid));
    // A stated rate's figure ("₹94.96" in "$1 = ₹94.96") stands only on the claim's own sources (the rate's page).
    const rateFigures = ratesIn(c.text).map((r) => ({ value: r.value, unit: r.to }));
    const facts = [...numbersIn(c.text).map((n) => ({ kind: 'number', ...n })), ...datesIn(c.text).map((d) => ({ kind: 'date', ...d }))].map((fact) => {
      const own = locate(fact, c.sourceIds, sentenceAt(c.text, fact.index));
      if (own) return { fact, state: own.why ? 'review' : 'found', ...own };
      const mayBeElsewhere = fact.kind === 'number' && specificFigure(fact) && !rateFigures.some((r) => sameFigure(fact, r));
      const away = mayBeElsewhere ? locate(fact, others, sentenceAt(c.text, fact.index)) : null;
      return away ? { fact, state: away.why ? 'review' : 'elsewhere', ...away } : { fact, state: 'pending' };
    });
    return { claim: c, facts };
  });

  // Worked-out figures, a round at a time: a result shown right can be a figure of the next ("₹25,889 = ₹1,39,746 − ₹1,13,857").
  // A stated rate counts once its own figure is shown right in the claim that states it ("₹94.96" on the exchange-rate
  // page), never because some other claim has a figure of the same value.
  const rates = rows.flatMap((row) => ratesIn(row.claim.text).filter((r) => shownFigures(row).some((f) => sameFigure(f, { value: r.value, unit: r.to }))));
  for (let round = 0; round < ROUNDS; round += 1) {
    const next = rows.map((row) => workOut(row, rows, rates));
    const changed = next.some((row, i) => row !== rows[i]);
    rows = next;
    if (!changed) break;
  }

  return rows.map(({ claim: c, facts }) => {
    if (!facts.length) return { claimId: c.id, status: 'nothing_to_check', found: [], missing: [], unchecked: [], worked: [], elsewhere: [], review: [], quote: null, sourceId: null };
    const whys = c.sourceIds.map((sid) => ({ sid, why: unreadWhy(sourceOf(sid), evOf(sid)) })).filter((x) => x.why);
    const unread = !c.sourceIds.length ? [{ sid: null, why: 'no source is linked to it' }] : whys;
    const unchecked = [];
    const missing = [];
    for (const x of facts.filter((y) => y.state === 'pending')) {
      if (unread.length) unchecked.push({ text: x.fact.text, sourceIds: unread.map((u) => u.sid).filter(Boolean), why: unread[0].why });
      else missing.push(x.fact.text);
    }
    const review = facts.filter((x) => x.state === 'review').map((x) => ({ text: x.fact.text, why: x.why, sourceId: x.sid, quote: sentenceAt(pageOf(x.sid).text, x.at) }));
    const first = facts.find((x) => x.state === 'found' && x.at >= 0);
    return {
      claimId: c.id,
      status: missing.length ? 'partial' : review.length ? 'review' : unchecked.length ? 'unchecked' : 'quoted',
      found: facts.filter((x) => x.state === 'found').map((x) => x.fact.text),
      missing,
      unchecked,
      worked: facts.filter((x) => x.state === 'worked').map((x) => ({ text: x.fact.text, how: x.how })),
      elsewhere: facts.filter((x) => x.state === 'elsewhere').map((x) => ({ text: x.fact.text, sourceId: x.sid })),
      review,
      quote: first ? sentenceAt(pageOf(first.sid).text, first.at) : null,
      sourceId: first?.sid ?? null,
    };
  });
}

// Words that say nothing about what a date is of.
const CONTEXT_STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'had', 'was', 'were', 'are', 'they', 'their', 'them', 'said', 'says', 'say', 'will', 'been', 'its', 'than', 'then', 'more', 'also', 'into', 'over', 'about', 'after', 'before', 'since', 'until',
  'mein', 'hai', 'hain', 'aur', 'par', 'tak', 'wale', 'wali', 'liye', 'baad', 'pehle', 'lagbhag', 'yani', 'yaani', 'kiya', 'kaha',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'sept', 'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']);

const CONTEXT_CHARS = 200;

/**
 * The words on either side of a date (five each, from the 200 characters around it), which say what the date is of:
 * "told police on 8 October". Only the text near the date is read, however long the page.
 */
function dateContext(text, at, length) {
  const around = [...text.slice(Math.max(0, at - CONTEXT_CHARS), at).split(/\s+/).slice(-5), ...text.slice(at + length, at + length + CONTEXT_CHARS).split(/\s+/).slice(0, 5)];
  return new Set(around.map((w) => w.toLowerCase().replace(/[^a-z]/g, '')).filter((w) => w.length >= 3 && !CONTEXT_STOP.has(w)));
}

/**
 * Dates that disagree: a claim's date that a source gives as a nearby different day (within 3 days, same month) for
 * the same thing — the words around the two dates share one ("Anthropic told police on 8 October" / "Police said they
 * were told on 7 October"); a page's other date is another event (a launch's "ship October 13" against a claim's
 * exchange-rate date of 16 Oct). [{ claimId, said, sources: [{ sourceId, publisher, date }] }].
 */
export function dateConflicts(pkg, evidenceById) {
  const out = [];
  for (const c of pkg.claims.filter((x) => x.type !== 'advice')) {
    for (const d of datesIn(c.text)) {
      const sources = [];
      const said = dateContext(c.text, d.index, d.text.length);
      // The claim's own sources only: an unrelated source's nearby date is another event.
      for (const src of pkg.sources.filter((s) => c.sourceIds.includes(s.id))) {
        const text = sourceText(evidenceById[src.evidenceId]);
        if (!text) continue;
        const dates = datesIn(text);
        if (dates.some((x) => sameDay(x, d))) continue;
        const near = dates.find((x) => x.month === d.month && Math.abs(x.day - d.day) <= 3 && [...dateContext(text, x.index, x.text.length)].some((w) => said.has(w)));
        if (near) sources.push({ sourceId: src.id, publisher: src.publisher, date: near.text });
      }
      if (sources.length) out.push({ claimId: c.id, said: d.text, sources });
    }
  }
  return out;
}

/**
 * What a person must look for on each page the app could not read whole: { [sourceId]: { facts: [text], why } }.
 * QC puts it into "Sources confirmed by a person", so one look at the page covers both.
 */
export function factsToLookFor(pkg, evidence) {
  const byId = Object.fromEntries((evidence ?? []).map((e) => [e.id, e]));
  const out = {};
  for (const p of claimProof(pkg, byId)) {
    for (const u of p.unchecked) {
      for (const sid of u.sourceIds) {
        out[sid] ??= { facts: [], why: u.why };
        if (!out[sid].facts.includes(u.text)) out[sid].facts.push(u.text);
      }
    }
  }
  return out;
}

const LABEL = 'Facts match their sources\' words';
const list = (xs) => xs.join(', ');
const firstFew = (xs, sep, n = 4) => (xs.length > n ? `${xs.slice(0, n).join(sep)}${sep}and ${xs.length - n} more` : xs.join(sep));

/** "c4: check 2.0, 50% on s1 (the site blocks automated reading)": the facts to check by hand, one line per claim and pages. */
function handLines(items) {
  const groups = new Map();
  for (const u of items) {
    const key = `${u.claimId}|${u.sourceIds.join(',')}`;
    groups.set(key, { ...u, texts: [...(groups.get(key)?.texts ?? []), u.text] });
  }
  return [...groups.values()].map((g) => `${g.claimId}: check ${list(g.texts)} on ${list(g.sourceIds) || 'its source'} (${g.why})`);
}

/**
 * The QC checks of a script's facts against its sources' text (Accuracy group). handChecked: the sources a person is
 * asked to confirm on the page anyway ("Sources confirmed by a person"); facts the app could not check on those pages
 * are listed there instead of asking twice.
 */
export function proofChecks(pkg, evidence, check, { handChecked = new Set() } = {}) {
  const byId = Object.fromEntries((evidence ?? []).map((e) => [e.id, e]));
  const proof = claimProof(pkg, byId);
  const partial = proof.filter((p) => p.status === 'partial');
  const unchecked = proof.flatMap((p) => p.unchecked.map((u) => ({ ...u, claimId: p.claimId })));
  const reviewed = proof.flatMap((p) => p.review.map((r) => ({ ...r, claimId: p.claimId })));
  const shown = proof.filter((p) => p.status !== 'nothing_to_check' && !p.missing.length && !p.unchecked.length && !p.review.length);
  const worked = proof.flatMap((p) => p.worked);
  const elsewhere = proof.flatMap((p) => p.elsewhere);
  const notes = [
    worked.length ? `worked out: ${firstFew(worked.map((w) => w.how), '; ')}` : '',
    elsewhere.length ? `in another source of this video: ${firstFew(elsewhere.map((e) => `${e.text} (${e.sourceId})`), ', ')}` : '',
  ].filter(Boolean);
  const byHand = handLines(unchecked.filter((u) => !u.sourceIds.length || !u.sourceIds.every((sid) => handChecked.has(sid))));
  const out = [];
  if (partial.length || reviewed.length) {
    const sourcesOf = (id) => pkg.claims.find((c) => c.id === id)?.sourceIds ?? [];
    const missing = partial.map((p) => `${p.claimId}: ${list(p.missing)} not in the text of ${list(sourcesOf(p.claimId))} (read in full)`);
    const flags = reviewed.map((r) => `${r.claimId}: ${r.text} is in ${r.sourceId} but its sentence says something different (${r.why})`);
    out.push(check('claims.quoted', 'Accuracy', LABEL, 'warn', [...missing, ...flags, ...byHand].join('; '),
      partial.length ? 'Open the source: if it is there (in a chart, an image or a table the page draws), tick; if you counted or worked it out, say how in the script; otherwise correct the figure or link the source that has it.'
        : 'Read the sentence in the source: change the claim to say what the source says, or link a source that says it your way.'));
  } else if (byHand.length) {
    out.push(check('claims.quoted', 'Accuracy', LABEL, 'manual', byHand.join('; '), 'Open the page, find each figure or date, then tick.'));
  } else {
    const handNote = unchecked.length ? `; ${unchecked.length} fact(s) on pages the app could not read whole are listed under "Sources confirmed by a person"` : '';
    out.push(check('claims.quoted', 'Accuracy', LABEL, 'pass', shown.length || unchecked.length
      ? `${shown.length} claim(s): every figure and date is in its source's text${notes.length ? ` (${notes.join('; ')})` : ''}${handNote}.`
      : 'No figures or dates to check.'));
  }
  const conflicts = dateConflicts(pkg, byId);
  out.push(conflicts.length
    ? check('claims.dates', 'Accuracy', 'Sources agree on the dates', 'warn', conflicts.map((x) => `${x.claimId} says ${x.said}; ${x.sources.map((s) => `${s.publisher}: ${s.date}`).join(', ')}`).join('; '), 'The sources differ: say which source gives which date, or use the one the primary source gives.')
    : check('claims.dates', 'Accuracy', 'Sources agree on the dates', 'pass', 'No source gives a different date for a claim.'));
  const quotes = quoteCardProof(pkg, byId);
  if (quotes.length) {
    const wrong = quotes.filter((q) => q.status === 'not_in_source');
    const unknown = quotes.filter((q) => q.status === 'unchecked');
    const label = 'Quote cards quote their source word for word';
    if (wrong.length) out.push(check('motion.quotes', 'Accuracy', label, 'fail', wrong.map((q) => `point ${q.point}: ${q.reason} (${q.publisher})`).join('; '), 'Copy the sentence word for word from the source (Studio → Motion…), or show the source page instead.'));
    else if (unknown.length) out.push(check('motion.quotes', 'Accuracy', label, 'manual', `No saved text for the source of point(s) ${unknown.map((q) => q.point).join(', ')}: compare the quote with the source by hand.`, 'Open the source and check every word, then tick.'));
    else out.push(check('motion.quotes', 'Accuracy', label, 'pass', `${quotes.length} quote card(s), each word for word in its source.`));
    const named = quotes.filter((q) => q.who);
    if (named.length) out.push(check('motion.quote_who', 'Accuracy', 'Quote cards name the right speaker', 'manual', named.map((q) => `point ${q.point}: "— ${q.who}"`).join('; '), 'Check in the source that this person or office said it, then tick.'));
  }
  return out;
}

/** Each quote card against its source's saved text: [{ sceneId, point, publisher, who, status: 'quoted'|'not_in_source'|'unchecked', reason }]. */
export function quoteCardProof(pkg, evidenceById) {
  return (pkg.scenes ?? []).flatMap((s, i) => {
    const m = s.broll?.kind === 'motion' ? s.broll.motion : null;
    if (m?.type !== 'quote') return [];
    const src = pkg.sources.find((x) => x.id === m.sourceId);
    const text = sourceText(evidenceById[src?.evidenceId]);
    const fits = text ? quoteFits(text, m.text) : null;
    const status = !text ? 'unchecked' : fits.ok ? 'quoted' : 'not_in_source';
    return [{ sceneId: s.id, point: i + 1, publisher: src?.publisher ?? 'its source', who: m.who ?? null, status, reason: fits?.reason ?? null }];
  });
}
