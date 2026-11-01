// The fact pack: what a news script may say, checked before it is written (news radar, 25 Oct 2026). Every source
// link is loaded; a link that does not load, or loads something other than the article, goes to doNotUse with the
// reason (25 Oct 2026: an earlier research agent made up 5 of 7 links for the PHP2Shell story). A fact is a sentence
// of a loaded page, word for word; it is usable only when another independent source (another publisher and site,
// not a copy of the same story) says it too. Numbers the sources give differently are flagged with wording that
// drops the number ("critical" for two CVSS scores).
//
//   const pack = await buildFactPack(topic.title, evidence, { fetchPage });
//   pack.facts        [{ id, quote, url, source, sourceId, date, card, alsoIn, sources, singleSource, usable, disputed, disputedValues, sayInstead }]
//   pack.sources      the pages that loaded [{ id, url, finalUrl, publisher, site, date, group, copyOf }]
//   pack.doNotUse     [{ url, publisher, reason }]
//   pack.rejected     claimed quotes that are not on their page [{ url, quote, reason }]
//   pack.numberDisagreements [{ context, values, bySource, useInstead, factIds }]
import { fetchPage as realFetchPage } from './fetch.js';
import { evidenceByIds } from './evidence.js';
import { saysWordForWord } from './source-words.js';
import { tokensOf } from '../media/page-text.js';
import { isHttpUrl, parseJson } from '../core/util.js';
import { analyse, anchorCount, backs, conflicts, copiesOf, factSentences, identifiersIn, namePattern, namesOf, sameSubject, sameWords, sentencesIn, termsOf, wireCredit } from './fact-match.js';

export const MAX_SOURCES = 12;
const MAX_CONFIRMED = 40;
const MAX_SINGLE = 20;
const FETCH_AT_ONCE = 4;

/** Why a loaded response cannot be used, or null when it can. */
export function rejectReason(page) {
  if (page.ok && !page.blocked) return null;
  if (page.blocked) return 'The publisher blocks automated reading (bot check or paywall): it cannot be checked';
  const s = page.status;
  if (s === 404 || s === 410) return `Could not load: HTTP ${s} Not found (the link is wrong or made up)`;
  if (s === 401) return 'Could not load: HTTP 401 Login or bot wall (it cannot be checked)';
  if (s === 403) return 'Could not load: HTTP 403 Blocked (paywalled or geo-restricted)';
  if (s === 429) return 'Could not load: HTTP 429 Rate-limited';
  if (s >= 500) return `Could not load: HTTP ${s} Server error`;
  return `Could not load: HTTP ${s}`;
}

const SECOND_LEVEL = /^(?:co|com|org|net|gov|ac|edu|ne|or)\.[a-z]{2}$/;
/** The site a link is on, for telling publishers apart: "thestar.com.my", "wikipedia.org". */
export function siteOf(url) {
  const parts = new URL(url).hostname.toLowerCase().replace(/^www\./, '').split('.');
  const two = parts.slice(-2).join('.');
  return parts.length >= 3 && SECOND_LEVEL.test(two) ? parts.slice(-3).join('.') : two;
}

const publisherKey = (name) => String(name ?? '').toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, '');
const fmtDate = (iso) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'date not stated');
const NOT_FOUND_TITLE = /\b(?:404|not found|does(?:n['’]t| not) exist|no longer available|page unavailable)\b/i;

/** True when a deep link opened the site's home page instead: the article is not at that address. */
function wentHome(url, finalUrl) {
  const asked = new URL(url);
  const got = new URL(finalUrl || url);
  return asked.pathname.length > 1 && got.pathname.replace(/\/+$/, '') === '' && asked.pathname !== got.pathname;
}

const shareOf = (want, have) => {
  let n = 0;
  for (const t of want) if (have.has(t)) n += 1;
  return want.size ? n / want.size : 1;
};

/** Why a page that loaded is still not usable for this story, or null. */
function pageProblem(ev, page, story) {
  if (wentHome(ev.url, page.finalUrl)) return "Opens the site's home page, not the article: the link is wrong or made up";
  if (NOT_FOUND_TITLE.test(page.title ?? '')) return `The page says "${String(page.title).slice(0, 60)}": the link is wrong or made up`;
  const text = String(page.excerpt ?? '');
  if (!text.trim()) return 'The page has no readable text';
  const claimed = termsOf(ev.title);
  if (claimed.size >= 2 && shareOf(claimed, termsOf(`${page.title ?? ''} ${page.description ?? ''} ${text.slice(0, 6000)}`)) < 0.5) {
    return `The page is not the article it was cited as ("${String(ev.title).slice(0, 80)}")`;
  }
  const all = `${page.title ?? ''} ${text}`;
  const ids = identifiersIn(all);
  // Distinctive-term check: extract uppercase (proper-noun / brand) words from the story title.
  // Words that are mixed-case in a non-title-case headline are genuine proper nouns
  // (e.g. "Sherpa", "Pocket" in "Sherpa and the future of AI-powered storytelling at Pocket FM").
  // When a strict subset of story terms come from those uppercase words, the page must mention
  // at least one of them — matching only generic words ("powered", "future") is not enough.
  // Fallback: if ALL story terms are title-case (common for news-style headlines like
  // "Widespread PHP Flaw May Cause Many Site Outages Today"), the proper set equals all terms
  // and is not a strict subset, so we fall back to the count-based guard below.
  const allPageTerms = termsOf(all);
  if (story.terms.size || story.ids.size) {
    if (![...story.ids].some((id) => ids.has(id))) {
      // Extract uppercase-starting words (≥2 chars after lowercasing) from the story title.
      const upperWords = (String(story.title ?? '').match(/\b[A-Z][A-Za-z][A-Za-z0-9]*\b/g) ?? []);
      const fromUpper = new Set(upperWords.flatMap((w) => [...termsOf(w)]));
      const proper = new Set([...story.terms].filter((t) => fromUpper.has(t)));
      if (proper.size > 0 && proper.size < story.terms.size) {
        // Story has a strict subset of distinctive proper-noun terms: require at least one.
        if (![...proper].some((t) => allPageTerms.has(t))) return 'The page does not mention this story';
      } else {
        // All story terms are uppercase (title-case headline) or none are: use count-based guard.
        const storyTermCount = [...story.terms].reduce((n, t) => n + (allPageTerms.has(t) ? 1 : 0), 0);
        const minTerms = story.terms.size >= 3 && !story.ids.size ? 2 : 1;
        if (storyTermCount < minTerms) return 'The page does not mention this story';
      }
    }
  }
  return null;
}

async function loadAll(evidence, fetchPage, story) {
  const loaded = [];
  const doNotUse = [];
  const one = async (ev) => {
    if (!isHttpUrl(ev.url)) return doNotUse.push({ url: ev.url, publisher: ev.publisher ?? null, reason: 'It is not a web link' });
    let page;
    try {
      page = await fetchPage(ev.url);
    } catch (err) {
      return doNotUse.push({ url: ev.url, publisher: ev.publisher ?? null, reason: `Could not load: ${err.message}` });
    }
    // The address the page ended at, read against the link (a relative one is a path on the same site).
    let finalUrl = null;
    try {
      finalUrl = new URL(page.finalUrl || ev.url, ev.url).toString();
    } catch {
      // not an address at all
    }
    if (!finalUrl || !isHttpUrl(finalUrl)) return doNotUse.push({ url: ev.url, publisher: ev.publisher ?? null, reason: `The page answered with an address that is not a web link ("${String(page.finalUrl).slice(0, 60)}")` });
    const read = { ...page, finalUrl };
    let reason;
    try {
      reason = rejectReason(read) ?? pageProblem(ev, read, story);
    } catch (err) {
      reason = `Could not be checked: ${err.message}`;
    }
    if (reason) return doNotUse.push({ url: ev.url, publisher: ev.publisher ?? null, reason });
    return loaded.push({ ev, page: read });
  };
  for (let i = 0; i < evidence.length; i += FETCH_AT_ONCE) await Promise.all(evidence.slice(i, i + FETCH_AT_ONCE).map(one));
  const order = new Map(evidence.map((e, i) => [e.url, i]));
  loaded.sort((a, b) => order.get(a.ev.url) - order.get(b.ev.url));
  return { loaded, doNotUse };
}

/** Sources that are not independent of each other share a group: one site, one publisher, one wire story, or copies. */
function grouped(loaded) {
  const sources = loaded.map(({ ev, page }, i) => {
    const text = String(page.excerpt);
    return {
      id: `S${i + 1}`, url: ev.url, finalUrl: page.finalUrl ?? ev.url, publisher: ev.publisher || siteOf(ev.url), site: siteOf(page.finalUrl || ev.url),
      date: page.published && !Number.isNaN(Date.parse(page.published)) ? page.published : ev.published_at ?? null,
      trustTier: ev.trust_tier ?? null, text, wire: wireCredit(text), sentences: sentencesIn(text),
    };
  });
  const parent = sources.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < sources.length; i += 1) {
    for (let j = i + 1; j < sources.length; j += 1) {
      const a = sources[i];
      const b = sources[j];
      const same = a.site === b.site || publisherKey(a.publisher) === publisherKey(b.publisher) || (a.wire && a.wire === b.wire) || copiesOf(a.sentences, b.sentences);
      if (same) parent[find(j)] = find(i);
    }
  }
  const byRoot = new Map();
  sources.forEach((s, i) => byRoot.set(find(i), [...(byRoot.get(find(i)) ?? []), s]));
  let g = 0;
  for (const members of byRoot.values()) {
    g += 1;
    const original = [...members].sort((a, b) => (Date.parse(a.date ?? '') || Infinity) - (Date.parse(b.date ?? '') || Infinity))[0];
    for (const s of members) Object.assign(s, { group: `G${g}`, copyOf: s === original ? null : original.id });
  }
  return sources;
}

function verifyClaims(claims, sources, doNotUse) {
  const candidates = [];
  const rejected = [];
  for (const claim of claims) {
    const quote = String(claim.quote ?? '').replace(/\s+/g, ' ').trim();
    const url = linkKey(claim.url);
    const src = sources.find((s) => s.url === url);
    const failed = doNotUse.find((d) => d.url === url);
    if (!src) rejected.push({ url: claim.url, quote, reason: failed ? `Its page could not be loaded (${failed.reason})` : 'Its page was not fetched' });
    else if (tokensOf(quote).length < 3) rejected.push({ url: claim.url, quote, reason: 'Too short to stand as a quote (3 words or more)' });
    else if (!saysWordForWord(src.text, quote)) rejected.push({ url: claim.url, quote, reason: 'It is not on the page word for word' });
    else candidates.push({ ...analyse(quote), src, claimed: true });
  }
  return { candidates, rejected };
}

function termIndex(candidates) {
  const index = new Map();
  candidates.forEach((c, i) => {
    for (const t of c.terms) {
      if (!index.has(t)) index.set(t, []);
      index.get(t).push(i);
    }
  });
  return (c) => [...new Set([...c.terms].flatMap((t) => index.get(t) ?? []))].map((i) => candidates[i]);
}

// What may stand as a fact, best first: backed by the most groups, then claimed, anchored, from a primary source, short.
const rankOf = (c) => [c.backers.size, c.claimed ? 1 : 0, anchorCount(c) ? 1 : 0, c.src.trustTier === 'primary' ? 1 : 0, -tokensOf(c.text).length];
const byRank = (a, b) => {
  const x = rankOf(a);
  const y = rankOf(b);
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
};

/** The story's own words and the words most of its sentences use: they do not tie two sentences together. */
function commonTerms(candidates, story) {
  const df = new Map();
  for (const c of candidates) for (const t of c.terms) df.set(t, (df.get(t) ?? 0) + 1);
  const floor = Math.max(5, 0.1 * candidates.length);
  return new Set([...story.terms, ...[...df].filter(([, n]) => n >= floor).map(([t]) => t)]);
}

function pickFacts(candidates, near, story) {
  const common = commonTerms(candidates, story);
  const patterns = new Map();
  for (const c of candidates) {
    if (!patterns.has(c.src.id)) patterns.set(c.src.id, namePattern(namesOf(c.src, story.terms)));
  }
  // A sentence that names another source relays it ("…," the Wiz researchers wrote): the two are one source on that
  // point, either way round. So are the same words on two sites: a quote, or a copy.
  for (const c of candidates) c.relays = new Set([...patterns].filter(([id, re]) => id !== c.src.id && re?.test(c.text)).map(([id]) => id));
  for (const c of candidates) {
    c.backers = new Map();
    for (const b of near(c)) {
      if (b.src.group === c.src.group || c.backers.has(b.src.group) || b.relays.has(c.src.id) || c.relays.has(b.src.id)) continue;
      if (backs(c, b, common) && !sameWords(c, b)) c.backers.set(b.src.group, b);
    }
  }
  const relevant = (c) => [...c.ids].some((id) => story.ids.has(id)) || [...c.terms].some((t) => story.terms.has(t));
  const used = new Set();
  const picked = [];
  let single = 0;
  for (const c of [...candidates].sort(byRank)) {
    if (used.has(c)) continue;
    const confirmed = c.backers.size >= 1;
    if (confirmed ? picked.length - single >= MAX_CONFIRMED : single >= MAX_SINGLE || !(c.claimed || (anchorCount(c) && relevant(c)))) continue;
    picked.push(c);
    if (!confirmed) single += 1;
    used.add(c);
    for (const b of c.backers.values()) used.add(b);
    for (const d of near(c)) if (backs(d, c, common)) used.add(d); // the same fact told again, in fewer words
  }
  return picked;
}

const cvssWord = (values, criticalGroups) => {
  if (criticalGroups >= 2) return 'critical';
  const low = Math.min(...values.map(Number));
  return low >= 9 ? 'critical' : low >= 7 ? 'high-severity' : low >= 4 ? 'medium-severity' : 'low-severity';
};

function cvssDisagreement(candidates) {
  const bySource = [];
  for (const c of candidates) for (const value of c.cvss) if (!bySource.some((b) => b.value === value && b.sourceId === c.src.id)) bySource.push({ value, source: c.src.publisher, url: c.src.url, sourceId: c.src.id });
  const values = [...new Set(bySource.map((b) => b.value))];
  if (values.length < 2) return null;
  const critical = new Set(candidates.filter((c) => (c.cvss.length || c.ids.size) && /\bcritical\b/i.test(c.text)).map((c) => c.src.group)).size;
  const word = cvssWord(values, critical);
  return { context: 'CVSS score', values, bySource, useInstead: `"${word}" (the sources give different scores: ${values.join(' / ')}; say it without the number)`, word };
}

const figureLabel = (f) => (f.unit === '%' ? `${f.digits}%` : f.text);

function figureDisagreements(picked, near) {
  const out = [];
  for (const c of picked) {
    for (const b of near(c)) {
      if (b.src.group === c.src.group || !sameSubject(c, b)) continue;
      for (const { unit, a, b: theirs } of conflicts(c, b)) {
        const values = [figureLabel(a), ...theirs.map(figureLabel)];
        const found = out.find((d) => d.unit === unit && d.values.some((v) => values.includes(v)));
        const entry = found ?? { unit, context: `${unit === '%' ? 'Share (%)' : `Figure (${unit})`}: ${[...c.terms].filter((t) => b.terms.has(t)).slice(0, 4).join(', ')}`, values: [], bySource: [], facts: new Set() };
        for (const [v, src] of [[figureLabel(a), c.src], ...theirs.map((g) => [figureLabel(g), b.src])]) {
          if (!entry.values.includes(v)) entry.values.push(v);
          if (!entry.bySource.some((x) => x.value === v && x.sourceId === src.id)) entry.bySource.push({ value: v, source: src.publisher, url: src.url, sourceId: src.id });
        }
        entry.facts.add(c).add(b);
        if (!found) out.push(entry);
      }
    }
  }
  return out.map(({ facts, ...d }) => {
    const nums = d.values.map((v) => parseFloat(v));
    const word = d.unit === '%' ? (nums.every((n) => n >= 50) ? '"most" (zyaadatar)' : '"a large share" (kaafi)') : null;
    return { ...d, facts, useInstead: `${word ? `${word}: ` : ''}say it without the number (the sources give ${d.values.join(' / ')})`, word };
  });
}

function asFact(c, i) {
  // How the other source agrees: the same identifiers, figures and dates, or (for a sentence with none) similar words.
  const match = anchorCount(c) ? 'same figures' : 'similar words';
  const alsoIn = [...c.backers.values()].map((b) => ({ sourceId: b.src.id, source: b.src.publisher, url: b.src.url, date: b.src.date, quote: b.text, match }));
  return {
    id: `F${i + 1}`, quote: c.text, url: c.src.url, source: c.src.publisher, sourceId: c.src.id, date: c.src.date,
    card: `${c.src.publisher} · ${fmtDate(c.src.date)}`, alsoIn, sources: 1 + c.backers.size, singleSource: c.backers.size < 1,
    usable: c.backers.size >= 1, disputed: false, disputedValues: [], sayInstead: null,
  };
}

/**
 * Build the fact pack for a story from its evidence rows ({ url, publisher, title, published_at, trust_tier }).
 * `claims` ([{ url, quote }]): quotes someone says a page has (a research agent, an AI draft); each is checked word for
 * word against its loaded page, and one that is not there is rejected with the reason.
 */
export async function buildFactPack(topic, evidence, { fetchPage = realFetchPage, claims = [], now = new Date() } = {}) {
  const story = { title: topic, terms: termsOf(topic), ids: identifiersIn(topic) };
  const seen = new Set();
  const wanted = [...evidence, ...claims.filter((c) => c.url).map((c) => ({ url: c.url, publisher: c.source ?? null, title: '' }))]
    .map((e) => ({ ...e, url: linkKey(e.url) }))
    .filter((e) => (seen.has(e.url) ? false : seen.add(e.url)))
    .slice(0, MAX_SOURCES);
  const { loaded, doNotUse } = await loadAll(wanted, fetchPage, story);
  const sources = grouped(loaded);
  const { candidates: claimed, rejected } = verifyClaims(claims, sources, doNotUse);
  const candidates = [...claimed, ...sources.flatMap((s) => factSentences(s.text).map((sentence) => ({ ...analyse(sentence), src: s, claimed: false })))];
  const near = termIndex(candidates);
  const picked = pickFacts(candidates, near, story);
  const facts = picked.map(asFact);
  const factOf = new Map(picked.map((c, i) => [c, facts[i]]));

  const numberDisagreements = [];
  const cvss = cvssDisagreement(candidates);
  if (cvss) {
    const { word, ...d } = cvss;
    const ids = picked.filter((c) => c.cvss.length).map((c) => factOf.get(c));
    for (const f of ids) Object.assign(f, { disputed: true, disputedValues: [...new Set([...f.disputedValues, ...cvss.values])], sayInstead: `"${word}"` });
    numberDisagreements.push({ ...d, factIds: ids.map((f) => f.id) });
  }
  for (const { facts: involved, word, unit, ...d } of figureDisagreements(picked, near)) {
    // Every fact that gives one of the values, not only the two sentences that showed the clash.
    const says = (c) => involved.has(c) || c.figures.some((f) => f.unit === unit && d.values.includes(figureLabel(f)));
    const ids = picked.filter(says).map((c) => factOf.get(c));
    for (const f of ids) Object.assign(f, { disputed: true, disputedValues: [...new Set([...f.disputedValues, ...d.values])], sayInstead: f.sayInstead ?? (word ?? 'the same point without the number') });
    numberDisagreements.push({ ...d, factIds: ids.map((f) => f.id) });
  }

  return {
    topic,
    checkedAt: now.toISOString(),
    independentSources: new Set(sources.map((s) => s.group)).size,
    sources: sources.map(({ text, sentences, wire, trustTier, ...s }) => s),
    doNotUse,
    rejected,
    facts,
    numberDisagreements,
  };
}

/** A link as the fact pack reads and lists it: without its #fragment (the same page). */
export function linkKey(url) {
  return String(url ?? '').replace(/#.*$/, '');
}

/** The facts a script may state: confirmed by two independent sources. */
export const usableFacts = (pack) => (pack?.facts ?? []).filter((f) => f.usable);

/** The fact pack of a topic in the database, from its evidence (up to MAX_SOURCES links); null when there is no topic. */
export async function topicFactPack(db, topicId, { fetchPage = realFetchPage, now } = {}) {
  const t = db.get('SELECT id, title, evidence_ids_json FROM topics WHERE id = ?', topicId);
  if (!t) return null;
  const evidence = evidenceByIds(db, parseJson(t.evidence_ids_json, []).slice(0, MAX_SOURCES)).filter((e) => e.status !== 'retracted');
  return buildFactPack(t.title, evidence, { fetchPage, now });
}
