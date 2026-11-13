// Evidence records: storage, manual URL capture, deepening and freshness re-checks.
import { z } from 'zod';
import { fetchPage } from './fetch.js';
import { figuresIn, sameFigure } from './figures.js';
import { heuristicExtract, aiExtract, readHash } from './extract.js';
import { aiConfigured } from '../ai/llm.js';
import { getOps } from '../core/settings.js';
import { invalid, notFound } from '../core/errors.js';
import { htmlToText, isHttpUrl, newId, nowIso, parseJson, truncate } from '../core/util.js';

export function decodeEvidence(row) {
  return row
    ? { ...row, is_vendor: Boolean(row.is_vendor), claims: parseJson(row.claims_json, []), open_questions: parseJson(row.open_questions_json, []) }
    : null;
}

export function getEvidence(db, id) {
  const row = decodeEvidence(db.get('SELECT * FROM evidence WHERE id = ?', id));
  if (!row) throw notFound('Evidence');
  return row;
}

/** A topic named after a page the app read: a research topic, or one "URL add karo" made (cluster_key "ev:…"). */
export const namedAfterPage = (topic) => topic?.origin === 'research' || String(topic?.cluster_key ?? '').startsWith('ev:');

/**
 * Whether a topic's title is the owner's own words (an idea he typed, or the idea bank), not a page's title: only then
 * does it reach an AI prompt as plain text, or let content skip human review without primary sources.
 */
export const titleIsOwners = (topic) => ['manual', 'idea_bank'].includes(topic?.origin) && !namedAfterPage(topic);

/**
 * A feed item's link is trusted for publishing only when it stays on the feed's own site
 * (aggregator or compromised feeds could otherwise inject arbitrary links). Evidence the
 * owner added by hand (no source_id) is trusted.
 */
export function evidenceLinkTrusted(db, ev) {
  if (!ev.source_id) return true;
  const src = db.get('SELECT url FROM sources WHERE id = ?', ev.source_id);
  if (!src) return false;
  try {
    // Never treat a public suffix (co.uk, com.au, ...) as an organisation boundary.
    // Exact host matching is conservative; www is the only automatic alias.
    const host = (url) => new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    return host(ev.url) === host(src.url);
  } catch {
    return false;
  }
}

export function evidenceByIds(db, ids) {
  return ids
    .map((id) => decodeEvidence(db.get('SELECT * FROM evidence WHERE id = ?', id)))
    .filter(Boolean)
    .map((e) => ({ ...e, linkTrusted: evidenceLinkTrusted(db, e) }));
}

export function insertEvidence(db, item, extraction) {
  const id = newId('ev');
  db.run(
    `INSERT INTO evidence (id, source_id, url, publisher, title, summary, excerpt, published_at, event_date, retrieved_at, content_hash,
      claims_json, what_changed, why_it_matters, availability, pricing, regions, limitations, confidence, open_questions_json,
      extraction_method, trust_tier, is_vendor, status, last_checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    id, item.source_id ?? null, item.url, item.publisher, item.title, item.summary ?? null, item.excerpt ?? null, item.published_at ?? null, item.event_date ?? null,
    item.retrieved_at ?? nowIso(), item.content_hash ?? null, JSON.stringify(extraction.claims), extraction.what_changed, extraction.why_it_matters,
    extraction.availability, extraction.pricing, extraction.regions, extraction.limitations, extraction.confidence, JSON.stringify(extraction.open_questions),
    extraction.extraction_method, item.trust_tier, item.is_vendor ? 1 : 0, item.content_hash ? nowIso() : null
  );
  return getEvidence(db, id);
}

function applyExtraction(db, id, x) {
  db.run(
    `UPDATE evidence SET claims_json = ?, what_changed = ?, why_it_matters = ?, availability = ?, pricing = ?, regions = ?, limitations = ?,
      confidence = ?, open_questions_json = ?, extraction_method = ? WHERE id = ?`,
    JSON.stringify(x.claims), x.what_changed, x.why_it_matters, x.availability, x.pricing, x.regions, x.limitations, x.confidence,
    JSON.stringify(x.open_questions), x.extraction_method, id
  );
}

export const manualEvidenceInput = z.object({
  url: z.string().trim().max(500).refine(isHttpUrl, 'Must be an http(s) URL'),
  publisher: z.string().trim().min(2).max(80),
  trust_tier: z.enum(['primary', 'reputable', 'community']),
  is_vendor: z.boolean(),
  title: z.string().trim().max(300).optional(),
  summary: z.string().trim().max(3000).optional(),
  published_at: z.string().trim().max(40).optional(),
});

/** Capture an announcement page the feeds don't cover (e.g. Anthropic, Meta, Mistral). */
export async function addEvidenceFromUrl(db, input) {
  const parsed = manualEvidenceInput.safeParse(input);
  if (!parsed.success) throw invalid('Evidence input is invalid', parsed.error.issues);
  const p = parsed.data;
  if (db.get('SELECT id FROM evidence WHERE url = ?', p.url)) throw invalid('This URL is already in the evidence list');
  let page = null;
  try {
    page = await fetchPage(p.url);
  } catch {
    page = null;
  }
  const title = p.title || page?.title;
  if (!title) {
    throw invalid('The page could not be read automatically (it may block bots). Enter the title and a short summary yourself.');
  }
  const published = p.published_at || page?.published || null;
  const item = {
    url: page?.finalUrl ?? p.url,
    publisher: p.publisher,
    title: htmlToText(title, 300),
    summary: htmlToText(p.summary || page?.description || '', 1500),
    excerpt: page?.ok ? page.excerpt : null,
    published_at: published && !Number.isNaN(Date.parse(published)) ? new Date(published).toISOString() : null,
    retrieved_at: nowIso(),
    content_hash: page?.ok ? page.contentHash : null,
    trust_tier: p.trust_tier,
    is_vendor: p.is_vendor,
  };
  const ev = insertEvidence(db, item, heuristicExtract(item));
  if (!page?.ok) {
    db.run('UPDATE evidence SET check_note = ? WHERE id = ?', 'Page blocks automated reading — title/summary entered manually; verify by opening the link.', ev.id);
  }
  return getEvidence(db, ev.id);
}

/**
 * How many sources one script draft may ask the AI to summarise. A topic can hold 20+ sources and a free Gemini key allows
 * about 20 requests a day per model: on 13 Nov 2026 one draft spent 23 of them on summaries and the script itself (1 request)
 * waited a day for the quota. The most valuable sources get the AI summary; the rest keep the plain one.
 */
export const AI_EXTRACT_PER_DRAFT = 4;
const TIER_RANK = { primary: 0, reputable: 1, community: 2 };
/** Most valuable source first: primary tier, then reputable, then community; within a tier the newest. A draft shows its first 8 sources, so the AI summaries go to those. */
export const bySourceValue = (a, b) => (TIER_RANK[a.trust_tier] ?? 3) - (TIER_RANK[b.trust_tier] ?? 3) || String(b.published_at ?? '').localeCompare(String(a.published_at ?? ''));

// Whether a stored AI summary still matches the text the AI would read now. A summary made by this version carries the fingerprint of its text;
// an older one has none, so it is kept only when the page text did not change in this run and there was page text when it was made.
function aiSummaryHolds(before, fresh, pageChanged) {
  const method = String(fresh.extraction_method ?? '');
  if (!method.startsWith('ai:')) return false;
  const stamped = /#([0-9a-f]{10})$/.exec(method)?.[1];
  if (stamped) return stamped === readHash(fresh);
  return Boolean(before.excerpt) && !pageChanged;
}
// A spent quota, a busy provider or no internet: asking again for the next source only wastes requests. A bad answer for one source is not.
const stopsAi = (err) => err?.code === 'ai_quota' || err?.code === 'ai_rate_limited' || err?.retryable === true || err?.details?.network === true;

/**
 * Fetch full article text for evidence behind a selected topic, then extract. The AI summarises at most `aiBudget` sources that
 * have no up-to-date AI summary (primary sources first, then the newest; never a retracted one); a source whose AI summary still
 * matches its text keeps it; a spent quota or a busy provider stops further AI calls in this run. deps = { fetch, extract } lets a
 * test stand in for the network and the AI.
 */
export async function deepenEvidence({ db, secrets, settings, evidenceIds, log, jobId, aiBudget = AI_EXTRACT_PER_DRAFT, deps = {} }) {
  const { fetch: fetchOne = fetchPage, extract = aiExtract } = deps;
  const results = [];
  const ops = getOps(db);
  let budget = aiBudget;
  let aiAvailable = aiConfigured(settings) && !ops.paused.paidGeneration;
  let leftPlain = 0;
  for (const ev of [...evidenceByIds(db, evidenceIds)].sort(bySourceValue)) {
    let page = null;
    try {
      page = await fetchOne(ev.url);
    } catch (err) {
      log?.(`could not fetch ${ev.url}: ${err.message}`, null, 'warn');
    }
    if (page?.ok) {
      db.run('UPDATE evidence SET excerpt = ?, content_hash = COALESCE(content_hash, ?), last_checked_at = ?, check_note = NULL WHERE id = ?', page.excerpt, page.contentHash, nowIso(), ev.id);
    } else if (page?.blocked) {
      db.run('UPDATE evidence SET check_note = ? WHERE id = ?', 'Publisher blocks automated reading — open the link to verify.', ev.id);
    }
    const fresh = getEvidence(db, ev.id);
    // an AI summary that still matches its text: keep it (no request, and a plain summary never replaces a better one)
    if (aiSummaryHolds(ev, fresh, Boolean(page?.ok) && page.excerpt !== ev.excerpt)) {
      results.push({ id: ev.id, method: fresh.extraction_method, fetched: Boolean(page?.ok), kept: true });
      continue;
    }
    let extraction = heuristicExtract(fresh);
    if (aiAvailable && fresh.status !== 'retracted' && budget > 0) {
      budget -= 1;
      try {
        extraction = await extract({ db, secrets, settings, item: fresh, jobId });
      } catch (err) {
        if (stopsAi(err)) {
          aiAvailable = false;
          log?.(`AI extraction stopped at ${ev.publisher}: ${err.message}; the other sources keep the plain summary`, null, 'warn');
        } else {
          log?.(`AI extraction skipped for ${ev.publisher}: ${err.message}`, null, 'warn');
        }
      }
    } else if (aiAvailable && fresh.status !== 'retracted') {
      leftPlain += 1;
    }
    applyExtraction(db, ev.id, extraction);
    results.push({ id: ev.id, method: extraction.extraction_method, fetched: Boolean(page?.ok) });
  }
  if (leftPlain) log?.(`AI summary for the ${aiBudget} most valuable sources only; ${leftPlain} more keep the plain summary (the free AI allows few requests a day)`);
  return results;
}

// What a source is cited for must still be on its page: its figures (prices, counts, sizes, percentages) and most of
// its wording. A page built in the browser shifts a little on every load and a seasonal banner comes and goes; neither
// changes what a video says. 18 Oct 2026: Meta's store and privacy pages read as "changed" on every check, so the
// Ray-Ban video could never pass, however often he confirmed them. A figure is a value with a unit, as the facts check
// reads it: "9 h" in a title is the page's "nine hours", and "$449" its "$449.00".
// A figure a source is cited for has a unit or a size (₹44,300, 12 MP, 9 h, 90%, 3K); a bare count ("Gen 3") does not.
const citedFigures = (text) => figuresIn(text).filter((f) => f.unit || f.size !== 1);
const wordsOf = (text) => new Set(String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));

/**
 * Share of the captured text's words still in the page's text (0..1). A page that grew (a new section, or more of it
 * read than before) still holds what was captured; only words that left count against it.
 */
function kept(captured, now) {
  const A = wordsOf(captured);
  const B = wordsOf(now);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both += 1;
  return both / A.size;
}

const STOP = new Set(['the', 'and', 'you', 'your', 'with', 'for', 'are', 'was', 'were', 'what', 'when', 'over', 'that', 'this', 'from', 'have', 'has', 'our', 'its', 'can', 'not', 'all', 'any', 'into', 'more', 'than', 'their', 'they', 'them', 'will', 'been', 'also', 'about', 'which', 'who', 'how', 'why', 'but', 'per']);

/**
 * Whether a page whose text moved still carries what the evidence is cited for: every cited figure, and either most of
 * the captured wording or most of the words of its own title and claims (a capture that took mostly the menu, as
 * Meta's privacy page did, is no baseline for the wording). { holds, missing, overlap, terms }
 */
export function citedStillThere(ev, page) {
  const citedText = [ev.title, ...(ev.claims ?? parseJson(ev.claims_json, [])).map((c) => c?.text)].join(' ');
  const pageText = [page.title, page.description, page.excerpt].join(' ');
  const figures = figuresIn(pageText, { spelled: true });
  const missing = [...new Set(citedFigures(citedText).filter((f) => !figures.some((g) => sameFigure(f, g))).map((f) => f.label))];
  const same = kept(ev.excerpt, page.excerpt);
  const cue = [...wordsOf(citedText)].filter((w) => !STOP.has(w));
  const onPage = wordsOf(pageText);
  const terms = cue.length ? cue.filter((w) => onPage.has(w)).length / cue.length : 0;
  return { holds: missing.length === 0 && (same >= 0.5 || terms >= 0.6), missing, overlap: Math.round(same * 100) / 100, terms: Math.round(terms * 100) / 100 };
}

/**
 * Re-verify sources shortly before approval/publishing. Removed pages are marked retracted;
 * materially changed pages are marked changed; both hold the content for human review. A page that came back empty
 * or cut short says nothing either way (unverifiable); one whose text only moved, with everything it is cited for
 * still there, stays as it was.
 */
export async function recheckEvidence(db, evidenceIds) {
  const report = { checkedAt: nowIso(), ok: [], changed: [], removed: [], unverifiable: [] };
  const ids = [...new Set(evidenceIds)];
  const records = evidenceByIds(db, ids);
  const found = new Set(records.map((e) => e.id));
  for (const id of ids) if (!found.has(id)) report.unverifiable.push({ id, reason: 'Evidence record is missing' });
  for (const ev of records) {
    let page;
    try {
      page = await fetchPage(ev.url);
    } catch (err) {
      report.unverifiable.push({ id: ev.id, url: ev.url, reason: err.message });
      db.run('UPDATE evidence SET check_note = ? WHERE id = ?', `Re-check failed: ${truncate(err.message, 200)}`, ev.id);
      continue;
    }
    if (page.status === 404 || page.status === 410) {
      db.run("UPDATE evidence SET status = 'retracted', last_checked_at = ?, check_note = ? WHERE id = ?", nowIso(), `Page returned HTTP ${page.status}`, ev.id);
      report.removed.push({ id: ev.id, url: ev.url, status: page.status });
    } else if (!page.ok) {
      db.run('UPDATE evidence SET check_note = ? WHERE id = ?', page.blocked ? 'Blocked automated re-check — verify manually' : `HTTP ${page.status}`, ev.id);
      report.unverifiable.push({ id: ev.id, url: ev.url, reason: page.blocked ? 'blocked' : `HTTP ${page.status}` });
    } else if (ev.content_hash && ev.content_hash !== page.contentHash && String(page.excerpt ?? '').trim().length < Math.min(80, 0.3 * String(ev.excerpt ?? '').trim().length)) {
      // An empty or cut-short answer (a page that sometimes sends only its shell) is not a change of the page.
      db.run('UPDATE evidence SET check_note = ? WHERE id = ?', 'The page came back empty or cut short — verify manually', ev.id);
      report.unverifiable.push({ id: ev.id, url: ev.url, reason: 'empty or cut-short page' });
    } else if (ev.content_hash && ev.content_hash !== page.contentHash) {
      const cited = citedStillThere(ev, page);
      if (!cited.holds) {
        const why = cited.missing.length ? `${cited.missing.join(', ')} no longer on the page` : `the page text is largely different (${Math.round(cited.overlap * 100)}% of the captured words still there)`;
        db.run("UPDATE evidence SET status = 'changed', excerpt = ?, content_hash = ?, last_checked_at = ?, check_note = ? WHERE id = ?", page.excerpt, page.contentHash, nowIso(), `Page changed since it was captured: ${why} — review the claims`, ev.id);
        report.changed.push({ id: ev.id, url: ev.url });
      } else if (ev.status !== 'active') {
        // Still what it is cited for, but an unresolved flag is his to clear, never a fetch's.
        report[ev.status === 'retracted' ? 'removed' : 'changed'].push({ id: ev.id, url: ev.url, reason: `Unresolved ${ev.status} status` });
      } else {
        db.run('UPDATE evidence SET excerpt = ?, content_hash = ?, last_checked_at = ?, check_note = NULL WHERE id = ?', page.excerpt, page.contentHash, nowIso(), ev.id);
        report.ok.push({ id: ev.id, url: ev.url, moved: true });
      }
    } else if (ev.status !== 'active') {
      // A second successful fetch cannot silently clear an unresolved editorial flag.
      report[ev.status === 'retracted' ? 'removed' : 'changed'].push({ id: ev.id, url: ev.url, reason: `Unresolved ${ev.status} status` });
    } else {
      // The text is saved with its hash: a source first read here (its feed gave only a title) gets its page text.
      db.run('UPDATE evidence SET excerpt = ?, content_hash = ?, last_checked_at = ?, check_note = NULL WHERE id = ?', page.excerpt, page.contentHash, nowIso(), ev.id);
      report.ok.push({ id: ev.id, url: ev.url });
    }
  }
  return report;
}

export function listEvidence(db, { limit = 100, status = null } = {}) {
  const rows = status
    ? db.all('SELECT * FROM evidence WHERE status = ? ORDER BY COALESCE(published_at, retrieved_at) DESC LIMIT ?', status, limit)
    : db.all('SELECT * FROM evidence ORDER BY COALESCE(published_at, retrieved_at) DESC LIMIT ?', limit);
  return rows.map(decodeEvidence).map(({ excerpt, ...rest }) => ({ ...rest, hasExcerpt: Boolean(excerpt) }));
}

export function setEvidenceStatus(db, id, status, note) {
  if (!['active', 'disputed', 'retracted', 'changed'].includes(status)) throw invalid('Unknown evidence status');
  getEvidence(db, id);
  db.run('UPDATE evidence SET status = ?, check_note = ? WHERE id = ?', status, note ?? null, id);
  return getEvidence(db, id);
}
