// The class of one failed AI request and the HTTP status of its answer, for tool_calls and the AI health lines. Pure; only these two values
// are kept, never the error's words. It reads what the adapters mark on their errors: httpStatus (an answer arrived), limitWindow ('day' or
// 'minute', only where the answer says which), timedOut, offline and refused. The marks change nothing in how a call is retried.

/** Every class there is: failureOf gives no other, and the screen has words for each (strings/en.ai.js). */
export const FAILURE_CLASSES = Object.freeze(['busy', 'limit', 'limit_day', 'limit_minute', 'timeout', 'offline', 'bad_answer', 'refused', 'key', 'other']);

function classOf(err, http) {
  const code = err?.code;
  if (code === 'ai_refusal' || err?.refused) return 'refused';
  if (code === 'ai_bad_output' || code === 'ai_truncated') return 'bad_answer';
  if (err?.limitWindow) return `limit_${err.limitWindow}`;
  // A wrong or missing key, and an account with no credit: both are his to fix, waiting does not help.
  const aboutKey = /API key/i.test(String(err?.message ?? '')) && (code === 'missing_requirement' || http === 400);
  if (aboutKey || code === 'ai_no_credit' || [401, 402, 403].includes(http)) return 'key';
  if (err?.timedOut || http === 408 || http === 504) return 'timeout';
  if (http === 429 || code === 'ai_rate_limited' || code === 'ai_quota') return 'limit';
  if (err?.offline || err?.details?.network === true) return 'offline';
  return http >= 500 || /overloaded/i.test(String(err?.message ?? '')) ? 'busy' : 'other';
}

export function failureOf(err) {
  const httpStatus = Number.isInteger(err?.httpStatus) ? err.httpStatus : null;
  const failClass = classOf(err, httpStatus);
  return { failClass: FAILURE_CLASSES.includes(failClass) ? failClass : 'other', httpStatus };
}

/** Which limit a provider's own words name, or null when they name none. */
export function limitWindowOf(said) {
  if (/per[ _-]?day|\b(RPD|TPD)\b/i.test(said)) return 'day';
  return /per[ _-]?min|\b(RPM|TPM)\b/i.test(said) ? 'minute' : null;
}
