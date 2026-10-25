// Build a sourced, quote-verified fact set before scripting.
// Rule: no script gets written until 3+ independent sources have been checked,
//   quotes are extracted verbatim, single-source facts are marked, and number
//   disagreements (e.g. two outlets give different CVSS scores) are surfaced.
//
// Usage:
//   const pack = await buildFactPack('PHP2Shell incident', evidence, { fetch });
//   // pack.facts      — verified fact sentences, each with url+source+quote+date
//   // pack.sources    — successfully fetched sources
//   // pack.doNotUse   — URLs that could not be loaded (with reason)
//   // pack.numberDisagreements — same-context stat with conflicting values across sources
// Introduced 25 Oct 2026 (news-radar).

/**
 * Returns a human-readable reason why a source URL cannot be used in a script,
 * or null if the response is usable.
 * @param {{ ok: boolean, status: number }} response
 * @returns {string|null}
 */
export function rejectReason(response) {
  if (response.ok) return null;
  const s = response.status;
  if (s === 404) return 'Could not load: HTTP 404 Not Found';
  if (s === 403) return 'Could not load: HTTP 403 Blocked (paywalled or geo-restricted)';
  if (s === 429) return 'Could not load: HTTP 429 Rate-limited';
  if (s >= 500) return `Could not load: HTTP ${s} Server error`;
  return `Could not load: HTTP ${s}`;
}

// Split a page text into fact sentences — any sentence that contains at least one digit.
// We split on sentence-ending punctuation followed by whitespace (not mid-number periods).
function factSentences(text) {
  const raw = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split(/(?<=[.!?])\s+|\n{2,}/);
  return raw
    .map((s) => s.trim())
    .filter((s) => s.length > 15 && /\d/.test(s));
}

// Extract all plain numbers (integer or decimal) from a string.
function numbersIn(text) {
  return [...String(text).matchAll(/\b(\d+(?:\.\d+)?)/g)].map((m) => m[1]);
}

// Extract a CVSS severity score from a sentence (e.g. "CVSS score is 9.2").
function cvssScore(text) {
  const m = String(text).match(/cvss[^.\n]*?([\d.]+)/i);
  return m ? m[1] : null;
}

/**
 * Build a fact pack: fetch every evidence URL, extract quote-level facts, mark
 * single-source facts, detect number disagreements (e.g. conflicting CVSS scores),
 * and collect URLs that could not be loaded.
 *
 * @param {string} topic         - Topic description (used for context only)
 * @param {Array<{
 *   url: string,
 *   publisher: string,
 *   trust_tier: string,
 *   published_at: string,
 *   title: string
 * }>} evidence                  - Evidence rows from the research pipeline
 * @param {{ fetch: Function }} options - Injectable fetch (for testability)
 * @returns {Promise<{
 *   facts: Array<{ url, source, quote, date, singleSource: boolean }>,
 *   sources: Array<{ url, publisher, date }>,
 *   doNotUse: Array<{ url, reason }>,
 *   numberDisagreements: Array<{ context, values: string[], useInstead: string }>
 * }>}
 */
export async function buildFactPack(topic, evidence, { fetch }) {
  const facts = [];
  const sources = [];
  const doNotUse = [];

  for (const ev of evidence) {
    let response;
    try {
      response = await fetch(ev.url);
    } catch (err) {
      doNotUse.push({ url: ev.url, reason: `Could not load: ${err.message}` });
      continue;
    }

    const reason = rejectReason(response);
    if (reason) {
      doNotUse.push({ url: ev.url, reason });
      continue;
    }

    // text may be a string already (test mocks) or a function (real fetch)
    const text = typeof response.text === 'function'
      ? await response.text()
      : (response.text ?? '');

    sources.push({ url: ev.url, publisher: ev.publisher, date: ev.published_at });

    for (const quote of factSentences(text)) {
      facts.push({
        url: ev.url,
        source: ev.publisher,
        quote,
        date: ev.published_at,
        singleSource: true, // default; updated below when multi-source confirmation found
      });
    }
  }

  // Multi-source confirmation: if the same number appears in 2+ distinct sources, the
  // facts containing it are no longer single-source (= confirmed by independent coverage).
  const numToSources = {}; // num → Set<publisher>
  for (const fact of facts) {
    for (const num of numbersIn(fact.quote)) {
      if (!numToSources[num]) numToSources[num] = new Set();
      numToSources[num].add(fact.source);
    }
  }
  for (const fact of facts) {
    for (const num of numbersIn(fact.quote)) {
      if (numToSources[num] && numToSources[num].size >= 2) {
        fact.singleSource = false;
        break;
      }
    }
  }

  // Number disagreements: detect when two sources give different values for the same
  // metric. Currently checks CVSS scores (the most common factual conflict in security stories).
  const numberDisagreements = [];

  const cvssBySource = {}; // publisher → cvss score string
  for (const fact of facts) {
    const score = cvssScore(fact.quote);
    if (score) cvssBySource[fact.source] = score;
  }
  const cvssValues = [...new Set(Object.values(cvssBySource))];
  if (cvssValues.length >= 2) {
    numberDisagreements.push({
      context: 'CVSS score',
      values: cvssValues,
      useInstead: '"critical" or "severe" (exact CVSS score is disputed between sources — use qualitative wording)',
    });
  }

  return { facts, sources, doNotUse, numberDisagreements };
}
