// The facts of a script against their sources (AI Edit plan, stage 1): every factual claim's
// numbers and dates must be in its source's own words (the excerpt saved with the evidence), and
// dates must agree across sources — "the report says 8 Oct, the police say 7 Oct": both are shown
// and he chooses. The sentence that holds the fact is kept as the claim's quote (the storyboard
// highlights it on the source page). A quote card must quote its source word for word.
import { quoteFits, sourceText } from '../research/source-words.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}(?:,?\\s+(\\d{4}))?\\b`, 'gi');
const MONTH_DAY = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'gi');
// A figure: 41, 41.5, 23,000, ₹1,499, $20, 72%, with its unit kept apart.
const NUMBER = /(?:[₹$€£]\s?)?\b\d[\d,]*(?:\.\d+)?\b(?:\s?%|\s?(?:percent|crore|lakh|million|billion|k)\b)?/gi;

const monthOf = (word) => MONTHS.findIndex((m) => m.startsWith(String(word).toLowerCase().replace(/\.$/, '').slice(0, 3)));

/** The dates in a text: [{ text, day, month (0–11), year|null }]. */
export function datesIn(text) {
  const out = [];
  const seen = new Set();
  const add = (m, day, mon, year) => {
    const month = monthOf(mon);
    const d = Number(day);
    if (month < 0 || d < 1 || d > 31) return;
    const key = `${m.index}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ text: m[0], day: d, month, year: year ? Number(year) : null });
  };
  for (const m of String(text).matchAll(DAY_MONTH)) add(m, m[1], m[2], m[3]);
  for (const m of String(text).matchAll(MONTH_DAY)) add(m, m[2], m[1], m[3]);
  return out;
}

/** The figures in a text, digits only ("23,000" → "23000"), dates and years left out. */
export function numbersIn(text) {
  const dateSpans = [...String(text).matchAll(DAY_MONTH), ...String(text).matchAll(MONTH_DAY)].map((m) => [m.index, m.index + m[0].length]);
  const inDate = (i) => dateSpans.some(([a, b]) => i >= a && i < b);
  const out = [];
  for (const m of String(text).matchAll(NUMBER)) {
    if (inDate(m.index)) continue;
    const digits = m[0].replace(/[^\d.]/g, '').replace(/\.$/, '');
    // A lone year is a date, and a single digit is too often "1 tip", "2 takes" to be a fact.
    if (!digits || /^(19|20)\d\d$/.test(digits) || digits.replace('.', '').length < 2) continue;
    out.push({ text: m[0].trim(), digits });
  }
  return out;
}

const sameDay = (a, b) => a.day === b.day && a.month === b.month && (a.year === null || b.year === null || a.year === b.year);

/** The sentence of `text` around position i (for a quote to show and highlight). */
function sentenceAt(text, i) {
  const start = Math.max(text.lastIndexOf('. ', i), text.lastIndexOf('\n', i));
  const ends = ['. ', '\n'].map((sep) => text.indexOf(sep, i)).filter((x) => x >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return text.slice(start < 0 ? 0 : start + 1, end).trim().slice(0, 300);
}

/** Where a figure is in a text (its digits, commas and spaces ignored), or -1. */
function figureAt(text, digits) {
  const plain = String(text).replace(/(\d),(\d)/g, '$1$2');
  const re = new RegExp(`(?<![\\d.])${digits.replace('.', '\\.')}(?![\\d])`);
  const m = re.exec(plain);
  return m ? m.index : -1;
}

/**
 * Each factual claim against its sources' saved text: { claimId, status, found, missing, quote,
 * sourceId }. status: 'quoted' (every figure and date is in a source), 'partial' (some are not),
 * 'nothing_to_check' (no figures or dates), 'unchecked' (no saved text for its sources).
 * evidenceById: { [evidenceId]: evidence row (title, summary, excerpt) }.
 */
export function claimProof(pkg, evidenceById) {
  const textOf = (sid) => sourceText(evidenceById[pkg.sources.find((s) => s.id === sid)?.evidenceId]) || null;
  return pkg.claims.filter((c) => c.type !== 'advice').map((c) => {
    const texts = c.sourceIds.map((sid) => ({ sid, text: textOf(sid) })).filter((x) => x.text);
    const facts = [...numbersIn(c.text).map((n) => ({ kind: 'number', ...n })), ...datesIn(c.text).map((d) => ({ kind: 'date', ...d }))];
    if (!facts.length) return { claimId: c.id, status: 'nothing_to_check', found: [], missing: [], quote: null, sourceId: null };
    if (!texts.length) return { claimId: c.id, status: 'unchecked', found: [], missing: facts.map((f) => f.text), quote: null, sourceId: null };
    const found = [];
    const missing = [];
    let quote = null;
    let sourceId = null;
    for (const f of facts) {
      const hit = texts.map(({ sid, text }) => {
        if (f.kind === 'number') return { sid, text, at: figureAt(text, f.digits) };
        const d = datesIn(text).find((x) => sameDay(x, f));
        return { sid, text, at: d ? text.indexOf(d.text) : -1 };
      }).find((h) => h.at >= 0);
      if (hit) {
        found.push(f.text);
        if (!quote) {
          quote = sentenceAt(hit.text, hit.at);
          sourceId = hit.sid;
        }
      } else missing.push(f.text);
    }
    return { claimId: c.id, status: missing.length ? 'partial' : 'quoted', found, missing, quote, sourceId };
  });
}

/**
 * Dates that disagree: a claim's date that a source gives as a nearby different day (within 3 days,
 * same month): [{ claimId, said, sources: [{ sourceId, publisher, date }] }].
 */
export function dateConflicts(pkg, evidenceById) {
  const out = [];
  for (const c of pkg.claims.filter((x) => x.type !== 'advice')) {
    for (const d of datesIn(c.text)) {
      const sources = [];
      // The claim's own sources only: an unrelated source's nearby date is another event.
      for (const src of pkg.sources.filter((s) => c.sourceIds.includes(s.id))) {
        const text = sourceText(evidenceById[src.evidenceId]);
        if (!text) continue;
        const dates = datesIn(text);
        if (dates.some((x) => sameDay(x, d))) continue;
        const near = dates.find((x) => x.month === d.month && Math.abs(x.day - d.day) <= 3);
        if (near) sources.push({ sourceId: src.id, publisher: src.publisher, date: near.text });
      }
      if (sources.length) out.push({ claimId: c.id, said: d.text, sources });
    }
  }
  return out;
}

/** The QC checks of a script's facts against its sources' text (Accuracy group). */
export function proofChecks(pkg, evidence, check) {
  const byId = Object.fromEntries((evidence ?? []).map((e) => [e.id, e]));
  const proof = claimProof(pkg, byId);
  const partial = proof.filter((p) => p.status === 'partial');
  const unchecked = proof.filter((p) => p.status === 'unchecked');
  const quoted = proof.filter((p) => p.status === 'quoted');
  const out = [];
  if (partial.length) out.push(check('claims.quoted', 'Accuracy', 'Facts match their sources\' words', 'warn', partial.map((p) => `${p.claimId}: not in its source: ${p.missing.join(', ')}`).join('; '), 'Check the figure or date against the source (Sources → open it), then correct the script or link the right source.'));
  else if (unchecked.length) out.push(check('claims.quoted', 'Accuracy', 'Facts match their sources\' words', 'manual', `No saved source text for ${unchecked.map((p) => p.claimId).join(', ')}: check their figures and dates by hand.`, 'Capture the source again (Research → evidence) or tick after checking.'));
  else out.push(check('claims.quoted', 'Accuracy', 'Facts match their sources\' words', 'pass', quoted.length ? `${quoted.length} claim(s): every figure and date is in its source's own words.` : 'No figures or dates to check.'));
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
