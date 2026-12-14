// W0.4 F5: what is kept of a failed publish attempt, so the next Meta failure can be told apart (a dead token, 190/463, from a
// passing one, 190 alone). Until 13 Dec the 57 failed attempts had an empty details_json. Nothing here holds a token: a
// text from outside is cut to a short length, its web addresses lose their query part, and secrets are masked.
import { redactString } from '../core/logger.js';

const MAX_TEXT = 200;
const MAX_ID = 64; // Meta's error type and trace id are short words; anything longer is not kept in full
export const scrub = (value, max = MAX_TEXT) => redactString(String(value).replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1')).slice(0, max);
const shortId = (value) => (value == null ? null : scrub(value, MAX_ID));

/** The part of a Meta error body worth keeping, as the `details` fields the adapters put on their errors. */
export function metaFields(e = {}) {
  return {
    graphCode: e.code ?? null,
    graphSubcode: e.error_subcode ?? null,
    graphType: shortId(e.type),
    graphTrace: shortId(e.fbtrace_id),
  };
}

/** Adds the Meta fields to an error just made (the error is the adapters' own, not shared). Returns the same error. */
export function withMetaDetails(error, e) {
  error.details = { ...(error.details ?? {}), ...metaFields(e) };
  return error;
}

/** The details_json of a failed or retried attempt. Never empty: it always says which error it was. */
export function failureDetails(err) {
  const d = err?.details ?? {};
  const hasMeta = d.graphCode !== undefined || d.graphSubcode !== undefined;
  return {
    errorCode: err?.code ?? null,
    status: err?.status ?? null,
    ...(hasMeta ? { meta: { code: d.graphCode ?? null, subcode: d.graphSubcode ?? null, type: shortId(d.graphType), trace: shortId(d.graphTrace) } } : {}),
    ...(d.containerStatus ? { containerStatus: scrub(d.containerStatus), containerDetail: scrub(d.containerDetail ?? '') } : {}),
    ...(d.uploadMethod ? { uploadMethod: scrub(d.uploadMethod) } : {}),
  };
}
