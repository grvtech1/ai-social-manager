// Results: the two requests of the comparison at the same age. The caller supplies the same API client as Home.
import { STRINGS } from '../../strings/en.js';
import { failText } from '../../../v2/core/request.js';
import { CHECK_INS } from './compare.model.js';

const PATH = '/api/analytics/compare';
const isRow = row => row !== null && typeof row === 'object' && !Array.isArray(row);
const isPost = post => isRow(post) && typeof post.id === 'string' && Array.isArray(post.availableHours);
const usable = data => isPost(data?.a) && isPost(data?.b) && Array.isArray(data.checkIns)
  && CHECK_INS.every(hours => data.checkIns.some(c => c.hours === hours && isRow(c.a) && isRow(c.b)));

/**
 * { failed: true } when no platform came, else { failed: false, results: [{ platform, data, lengths }], missing: [platform] }. One platform that
 * cannot be read (not found, a bad answer) does not hide the other.
 */
export async function loadComparisons(api, { shared }) {
  const asked = await Promise.allSettled(shared.map(async ({ platform, a, b, lengths }) =>
    ({ platform, lengths: lengths ?? [null, null], data: await api('GET', `${PATH}?${new URLSearchParams({ a, b })}`) })));
  const results = asked.filter(r => r.status === 'fulfilled' && usable(r.value.data)).map(r => r.value);
  if (!results.length) return { failed: true };
  return { failed: false, results, missing: shared.map(s => s.platform).filter(platform => !results.some(r => r.platform === platform)) };
}

/**
 * { ok: true }, or { ok: false, message, uncertain }: the server's own sentence when it refused the numbers; the transport's own sentence, flagged
 * `uncertain`, when the line was lost (the numbers may be saved); else the plain one.
 */
export async function saveNumbers(api, postId, body) {
  try {
    await api('POST', `${PATH}/${encodeURIComponent(postId)}/numbers`, body);
    return { ok: true };
  } catch (err) {
    const saveFailed = STRINGS.results.same.add.saveFailed;
    if (err?.code === 'offline' || err?.code === 'timeout') return { ok: false, uncertain: true, message: failText(err, saveFailed) };
    const refused = err?.status >= 400 && err.status < 500 && typeof err.message === 'string' && err.message;
    return { ok: false, message: refused || saveFailed };
  }
}
