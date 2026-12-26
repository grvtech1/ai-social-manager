// The script side of the fact pack (src/research/fact-pack.js), 25 Oct 2026. A news script states only fact-pack facts:
// the writer is given the confirmed facts (two independent sources), the wording for numbers the sources disagree on
// and the links that failed; the script it returns is checked. Every number, identifier and date it says or shows must
// be in a confirmed fact and never a disputed one; every claim must be a confirmed fact's quote, word for word; each
// such claim becomes an on-screen source card (source name + date).
import { usableFacts } from '../research/fact-pack.js';
import { analyse, identifiersIn } from '../research/fact-match.js';
import { datesIn, figuresIn, sameFigure } from '../research/figures.js';
import { saysWordForWord } from '../research/source-words.js';
import { tokensOf } from '../media/page-text.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CLAIM_MIN_WORDS = 4;
const VISUAL_TEXT = ['kicker', 'headline', 'sub', 'heading', 'value', 'label', 'text', 'note', 'question', 'cta', 'title'];

/** Everything a package says or shows: narration, hooks, on-screen text, pop-ups and the cover. */
export function scriptTexts(pkg) {
  const out = [];
  for (const s of pkg.scenes ?? []) {
    out.push({ where: s.id, text: s.narration ?? '' });
    const v = s.visual ?? {};
    for (const key of VISUAL_TEXT) if (typeof v[key] === 'string') out.push({ where: `${s.id} (on screen)`, text: v[key] });
    for (const item of [...(v.items ?? []), ...(v.steps ?? []), ...(v.events ?? [])]) out.push({ where: `${s.id} (on screen)`, text: typeof item === 'string' ? item : [item?.text, item?.what, item?.date].filter(Boolean).join(' ') });
    for (const b of s.beats ?? []) out.push({ where: `${s.id} (pop-up)`, text: b.text });
  }
  for (const h of pkg.hooks ?? []) out.push({ where: 'hook', text: h.text });
  if (pkg.cover?.text) out.push({ where: 'cover', text: pkg.cover.text });
  return out;
}

const IDS = [/\bCVE-\d{4}-\d{4,7}\b/gi, /\bGHSA(?:-[a-z0-9]{4}){3}\b/gi, /(?<![\w.])v?\d+\.\d+\.\d+(?![\w.]*\d)/gi];
const withoutIds = (text) => IDS.reduce((s, re) => s.replace(re, ' '), String(text ?? ''));
const counted = (f) => f.unit || f.digits.replace('.', '').length >= 2; // "2FA", "3 kaam" are not facts
const dateKey = (d) => `${d.day}-${d.month}`;

/** What a script may state, from the confirmed facts: their identifiers, figures and dates, minus disputed numbers. */
function allowedFrom(pack) {
  const ids = new Set();
  const figures = [];
  const dates = new Set();
  for (const f of usableFacts(pack)) {
    const a = analyse(f.quote);
    a.ids.forEach((id) => ids.add(id));
    figures.push(...a.figures);
    a.dates.forEach((d) => dates.add(d));
  }
  const disputed = [];
  for (const d of pack.numberDisagreements ?? []) {
    for (const v of d.values) for (const fig of figuresIn(v)) disputed.push({ fig, useInstead: d.useInstead, context: d.context });
  }
  return { ids, figures, dates, disputed };
}

function figureProblems(where, text, allowed) {
  const problems = [];
  for (const id of identifiersIn(text)) {
    if (!allowed.ids.has(id)) problems.push({ where, kind: 'id', text: `${where}: "${id.toUpperCase()}" is in no confirmed fact` });
  }
  for (const f of figuresIn(withoutIds(text)).filter(counted)) {
    const clash = allowed.disputed.find((d) => sameFigure(f, d.fig));
    if (clash) problems.push({ where, kind: 'disputed', text: `${where}: "${f.label}" is a number the sources disagree on (${clash.context}): say ${clash.useInstead}` });
    else if (!allowed.figures.some((g) => sameFigure(f, g))) problems.push({ where, kind: 'figure', text: `${where}: "${f.label}" is in no confirmed fact` });
  }
  for (const d of datesIn(withoutIds(text))) {
    if (!allowed.dates.has(dateKey(d))) problems.push({ where, kind: 'date', text: `${where}: "${d.day} ${MONTHS[d.month]}" is in no confirmed fact` });
  }
  return problems;
}

/** The fact a claim quotes (its quote, or a quote that backs it), usable facts first; null when it quotes none. */
function factOfClaim(text, pack) {
  if (tokensOf(text).length < CLAIM_MIN_WORDS) return null;
  const facts = [...usableFacts(pack), ...(pack.facts ?? []).filter((f) => !f.usable)];
  return facts.find((f) => saysWordForWord(f.quote, text) || f.alsoIn.some((a) => saysWordForWord(a.quote, text))) ?? null;
}

/**
 * Check a package against its fact pack: { ok, problems: [{ where, kind, text }], cards: [{ sceneId, claimId, factId,
 * source, date, label, url }] }. Advice claims need no source; every other claim must quote a confirmed fact.
 */
export function checkScriptFacts(pkg, pack) {
  const allowed = allowedFrom(pack);
  const problems = scriptTexts(pkg).flatMap(({ where, text }) => figureProblems(where, text, allowed));
  const claims = new Map((pkg.claims ?? []).map((c) => [c.id, c]));
  const cards = [];
  for (const scene of pkg.scenes ?? []) {
    for (const id of scene.claimIds ?? []) {
      const claim = claims.get(id);
      if (!claim || claim.type === 'advice') continue;
      const fact = factOfClaim(claim.text, pack);
      if (!fact) problems.push({ where: scene.id, kind: 'claim', text: `${scene.id}: claim ${id} is not a fact-pack quote ("${String(claim.text).slice(0, 80)}")` });
      else if (!fact.usable) problems.push({ where: scene.id, kind: 'claim', text: `${scene.id}: claim ${id} has one source only (${fact.source}): it is not used in a script` });
      else cards.push({ sceneId: scene.id, claimId: id, factId: fact.id, source: fact.source, date: fact.date, label: fact.card, url: fact.url });
    }
  }
  return { ok: problems.length === 0, problems, cards };
}

const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'date not stated');

/**
 * What the script writer is told: `rules` (the app's own words) and `facts` (web text: wrap it as untrusted data).
 * Only confirmed facts are listed; one-source facts are only counted.
 */
export function factPackPrompt(pack) {
  const rules = [
    'FACT PACK RULES (this is a news story): state only these facts: the numbered facts of the fact pack, each confirmed by two independent sources.',
    '- For every factual claim, copy the fact\'s quote word for word into the claim text, and give the claim to the scene that says it. Say it in your own words in the narration.',
    '- Never say or show a number listed under NUMBERS IN DISPUTE: use the wording given there instead ("critical", "zyaadatar").',
    '- No other facts, numbers, versions, dates or sources. A link under DO NOT USE did not load or is not the article: never cite it.',
  ].join('\n');
  const usable = usableFacts(pack);
  const lines = [`CHECKED: ${day(pack.checkedAt)} · ${pack.independentSources} independent source(s) loaded`];
  for (const f of usable) {
    const also = f.alsoIn.map((a) => a.source).join(', ');
    lines.push(`${f.id} [${f.card}; also: ${also}] "${f.quote}"${f.disputed ? ` (a number in it is disputed: say ${f.sayInstead})` : ''}`);
  }
  if (!usable.length) lines.push('(no fact is confirmed by two independent sources: make no factual claims; advice only)');
  if (pack.numberDisagreements?.length) {
    lines.push('NUMBERS IN DISPUTE:');
    for (const d of pack.numberDisagreements) lines.push(`- ${d.context}: ${d.values.join(' / ')} → ${d.useInstead}`);
  }
  const single = (pack.facts ?? []).filter((f) => f.singleSource).length;
  if (single) lines.push(`ONE SOURCE ONLY (not confirmed, do not state): ${single} fact(s)`);
  if (pack.doNotUse?.length) {
    lines.push('DO NOT USE:');
    for (const d of pack.doNotUse) lines.push(`- ${d.url} — ${d.reason}`);
  }
  return { rules, facts: lines.join('\n') };
}

const cut = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s ?? ''));

/**
 * What a package keeps of its fact pack: the confirmed facts with their cards and backing quotes (so QC can check an
 * edited script again), the counts, disputes and refused links.
 */
export function compactPack(pack) {
  return {
    checkedAt: pack.checkedAt,
    independentSources: pack.independentSources,
    facts: usableFacts(pack).map(({ id, quote, url, source, date, card, sources, disputed, disputedValues, sayInstead, alsoIn }) => ({
      id, quote, url, source, date, card, sources, usable: true, disputed, disputedValues, sayInstead, alsoIn: alsoIn.map((a) => ({ source: a.source, quote: a.quote })),
    })),
    singleSource: (pack.facts ?? []).filter((f) => f.singleSource).length,
    rejected: (pack.rejected ?? []).length,
    doNotUse: (pack.doNotUse ?? []).map(({ url, reason }) => ({ url, reason: cut(reason, 400) })),
    numberDisagreements: (pack.numberDisagreements ?? []).map(({ context, values, useInstead }) => ({ context: cut(context, 200), values, useInstead: cut(useInstead, 400) })),
  };
}

/** A package with its fact pack, the script check's result and a source card for every claim. */
export function withFactPack(pkg, pack) {
  const check = checkScriptFacts(pkg, pack);
  return { ...pkg, factPack: compactPack(pack), factCheck: { ok: check.ok, problems: check.problems.slice(0, 40).map((p) => cut(p.text, 400)) }, sourceCards: check.cards.slice(0, 40) };
}

/** QC check for a news script: everything it says is in its fact pack (null for a script without one). */
export function factPackCheck(pkg) {
  if (!pkg.factPack) return null;
  const res = checkScriptFacts(pkg, pkg.factPack);
  const base = { id: 'facts.pack', group: 'Accuracy', label: 'Only fact-pack facts' };
  if (res.ok) return { ...base, status: 'pass', detail: `Every number and claim is a confirmed fact (${pkg.factPack.facts.length} confirmed, ${pkg.factPack.independentSources} independent sources).`, fix: null };
  return {
    ...base,
    status: 'fail',
    detail: res.problems.slice(0, 4).map((p) => p.text).join('; ') + (res.problems.length > 4 ? `; and ${res.problems.length - 4} more` : ''),
    fix: 'Say it without that number (the fact pack gives the wording, such as "critical" or "zyaadatar"), or cut the line. A claim must quote a confirmed fact word for word.',
  };
}
