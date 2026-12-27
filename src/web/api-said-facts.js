// "Facts you said" (Check), for a video from his recording: each date and number he says, and the sentence of a page he
// read that has the same one.
//   GET  /api/content/:id/said-facts          -> { facts: [{ key, said, sentence, state, quote, page }], page, offer }
//   POST /api/content/:id/said-facts { url }  -> the same after that one page is read, with changed (the report's
//                                                warning became a pass) or problem ('address' | 'private' | 'unread')
// One press reads one page, with the app's guarded reader (fetchPage: public addresses only). No AI, nothing about the
// video is sent anywhere, no version is made, so an approval stays.
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { htmlToText, isHttpUrl, nowIso } from '../core/util.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { factsState, PAGE_CHECKED, videoFacts } from '../content/said-facts-state.js';
import { currentVersion, getItem } from '../content/store.js';
import { refreshFactsCheck } from '../qc/recording-facts.js';
import { insertEvidence } from '../research/evidence.js';
import { heuristicExtract } from '../research/extract.js';
import { fetchPage } from '../research/fetch.js';
import { factsOnPage, howMany } from '../research/said-facts.js';
import { ok, readJson } from './http.js';

const Body = z.object({ url: z.string().trim().max(2000).refine(isHttpUrl) }).strict(); // the field takes as many (facts.view.js)
const PRIVATE = new Set(['blocked_address', 'blocked_port']);
const OFFER_DAYS = 60;
const OFFER_PAGES = 60; // the newest pages, each only to OFFER_TEXT: the app answers nobody else while it reads them
const OFFER_TEXT = 20_000; // letters: enough to know the page he read
const TEXT_PAGE = /^\s*(text\/(html|plain)|application\/xhtml\+xml)\b/i;

function recordingOf(db, id) {
  getItem(db, id); // 404 for an unknown video
  const version = currentVersion(db, id);
  return version && isRecordingOrigin(version.package) ? version : null;
}

/** A page the app read lately that has 2 or more of his facts: it may be the one he read. */
function offerOf(db, facts) {
  if (facts.length < 2) return null;
  const since = new Date(Date.now() - OFFER_DAYS * 86_400_000).toISOString();
  const rows = db.all("SELECT url, title, excerpt FROM evidence WHERE status = 'active' AND excerpt IS NOT NULL AND retrieved_at >= ? ORDER BY retrieved_at DESC LIMIT ?", since, OFFER_PAGES);
  const best = rows.map((r) => ({ url: r.url, title: r.title, has: howMany(facts, r.excerpt.slice(0, OFFER_TEXT)) }))
    .reduce((top, r) => (r.has > (top?.has ?? 1) ? r : top), null);
  return best ? { url: best.url, title: best.title } : null;
}

function answer(db, id) {
  const version = recordingOf(db, id);
  if (!version) return { facts: [], page: null, offer: null };
  const state = factsState(db, id, version.package);
  return { ...state, offer: state.page ? null : offerOf(db, state.facts) };
}

async function readPage(url) {
  try {
    const page = await fetchPage(url);
    // A picture or a PDF comes back as its raw bytes: a run of digits in them would pass for a number of the page.
    const words = (!page.contentType || TEXT_PAGE.test(page.contentType)) && !page.excerpt.startsWith('%PDF');
    return page.ok && words && page.excerpt.trim() ? { page } : { problem: 'unread' };
  } catch (err) {
    return { problem: PRIVATE.has(err.code) ? 'private' : 'unread' };
  }
}

/** The page as evidence. An address the app already has is used again (one row for one address). */
function saveEvidence(db, url, page) {
  const known = db.get('SELECT id, content_hash FROM evidence WHERE url IN (?, ?)', url, page.finalUrl);
  if (known) {
    // a page the app had only a title of gets its text, as a re-check gives it
    if (!known.content_hash) db.run('UPDATE evidence SET excerpt = ?, content_hash = ?, last_checked_at = ? WHERE id = ?', page.excerpt, page.contentHash, nowIso(), known.id);
    return known.id;
  }
  const item = {
    url: page.finalUrl,
    publisher: new URL(page.finalUrl).hostname.replace(/^www\./, ''),
    title: page.title || page.finalUrl,
    summary: htmlToText(page.description, 1500),
    excerpt: page.excerpt,
    published_at: page.published && !Number.isNaN(Date.parse(page.published)) ? new Date(page.published).toISOString() : null,
    retrieved_at: nowIso(),
    content_hash: page.contentHash,
    trust_tier: 'community',
    is_vendor: false,
  };
  return insertEvidence(db, item, heuristicExtract(item)).id;
}

export function registerSaidFacts(router, { db }) {
  const base = '/api/content/:id/said-facts';

  router.get(base, (_req, res, { id }) => ok(res, answer(db, id)));

  router.post(base, async (req, res, { id }) => {
    if (!recordingOf(db, id)) throw invalid('This video is not made from your recording.');
    const parsed = Body.safeParse(await readJson(req, 8192));
    if (!parsed.success) return ok(res, { ...answer(db, id), problem: 'address' });
    const { page, problem } = await readPage(parsed.data.url);
    if (problem) return ok(res, { ...answer(db, id), problem });
    db.tx((tx) => {
      const version = recordingOf(tx, id); // read again: the page took a while
      if (!version) return;
      const facts = videoFacts(tx, version.package);
      const title = page.title || page.finalUrl;
      tx.audit('owner', PAGE_CHECKED, id, {
        versionId: version.id, evidenceId: saveEvidence(tx, parsed.data.url, page), url: page.finalUrl, title,
        asked: facts.map((f) => f.key), found: factsOnPage(facts, [page.title, page.description, page.excerpt].join('\n')),
      });
    });
    const changed = refreshFactsCheck(db, id);
    return ok(res, { ...answer(db, id), changed });
  });
}
