// What the Ideas card shows of a story's fact pack (GET /api/topics/:id/factpack, src/research/fact-pack.js), before
// the video is made: the confirmed facts with their source card (name + date) and who else says them, the numbers the
// sources disagree on with what to say instead, how many facts had one source only, and the links refused with the
// reason. Pure data, so it is tested without a browser.

import { FACTPACK } from './strings.js';

/** The rows of the fact pack panel. */
export function factPackRows(pack) {
  const facts = pack?.facts ?? [];
  const confirmed = facts.filter((f) => f.usable).map((f) => ({
    id: f.id,
    quote: f.quote,
    card: f.card,
    url: f.url,
    also: (f.alsoIn ?? []).map((a) => a.source).join(', '),
    match: f.alsoIn?.[0]?.match ?? null,
    disputed: Boolean(f.disputed),
    sayInstead: f.sayInstead ?? null,
  }));
  const singleSource = facts.filter((f) => f.singleSource).length;
  const doNotUse = (pack?.doNotUse ?? []).map((d) => ({ url: d.url, reason: d.reason }));
  const disputes = (pack?.numberDisagreements ?? []).map((d) => ({ context: d.context, values: d.values, useInstead: d.useInstead }));
  const summary = [
    FACTPACK.summary_confirmed(confirmed.length),
    FACTPACK.summary_sources(pack?.independentSources ?? 0),
    singleSource ? FACTPACK.summary_singleSource(singleSource) : null,
    doNotUse.length ? FACTPACK.summary_refused(doNotUse.length) : null,
  ].filter(Boolean).join(' · ');
  return { summary, confirmed, disputes, singleSource, doNotUse, rejected: (pack?.rejected ?? []).length };
}
