// Evidence records: storage, manual URL capture, deepening and freshness re-checks.
import { z } from 'zod';
import { fetchPage } from './fetch.js';
import { heuristicExtract, aiExtract } from './extract.js';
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

/** Fetch full article text for evidence behind a selected topic, then extract (AI if configured). */
export async function deepenEvidence({ db, secrets, settings, evidenceIds, log, jobId }) {
  const results = [];
  const ops = getOps(db);
  for (const ev of evidenceByIds(db, evidenceIds)) {
    let page = null;
    try {
      page = await fetchPage(ev.url);
    } catch (err) {
      log?.(`could not fetch ${ev.url}: ${err.message}`, null, 'warn');
    }
    if (page?.ok) {
      db.run('UPDATE evidence SET excerpt = ?, content_hash = COALESCE(content_hash, ?), last_checked_at = ?, check_note = NULL WHERE id = ?', page.excerpt, page.contentHash, nowIso(), ev.id);
    } else if (page?.blocked) {
      db.run('UPDATE evidence SET check_note = ? WHERE id = ?', 'Publisher blocks automated reading — open the link to verify.', ev.id);
    }
    const fresh = getEvidence(db, ev.id);
    let extraction = heuristicExtract(fresh);
    if (aiConfigured(settings) && !ops.paused.paidGeneration) {
      try {
        extraction = await aiExtract({ db, secrets, settings, item: fresh, jobId });
      } catch (err) {
        log?.(`AI extraction skipped for ${ev.publisher}: ${err.message}`, null, 'warn');
      }
    }
    applyExtraction(db, ev.id, extraction);
    results.push({ id: ev.id, method: extraction.extraction_method, fetched: Boolean(page?.ok) });
  }
  return results;
}

/**
 * Re-verify sources shortly before approval/publishing. Removed pages are marked retracted;
 * materially changed pages are marked changed; both hold the content for human review.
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
    } else if (ev.content_hash && ev.content_hash !== page.contentHash) {
      db.run("UPDATE evidence SET status = 'changed', excerpt = ?, content_hash = ?, last_checked_at = ?, check_note = ? WHERE id = ?", page.excerpt, page.contentHash, nowIso(), 'Page text changed since it was first captured — review the claims', ev.id);
      report.changed.push({ id: ev.id, url: ev.url });
    } else if (ev.status !== 'active') {
      // A second successful fetch cannot silently clear an unresolved editorial flag.
      report[ev.status === 'retracted' ? 'removed' : 'changed'].push({ id: ev.id, url: ev.url, reason: `Unresolved ${ev.status} status` });
    } else {
      db.run('UPDATE evidence SET content_hash = COALESCE(content_hash, ?), last_checked_at = ?, check_note = NULL WHERE id = ?', page.contentHash, nowIso(), ev.id);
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
