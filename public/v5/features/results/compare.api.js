// Results: the two requests of the comparison at the same age. The caller supplies the same API client as Home.
import { STRINGS } from '../../strings/en.js';
import { CHECK_INS } from './compare.model.js';

const PATH = '/api/analytics/compare';
const isRow = row => row !== null && typeof row === 'object' && !Array.isArray(row);
const isPost = post => isRow(post) && typeof post.id === 'string' && Array.isArray(post.availableHours);
const usable = data => isPost(data?.a) && isPost(data?.b) && Array.isArray(data.checkIns)
  && CHECK_INS.every(hours => data.checkIns.some(c => c.hours === hours && isRow(c.a) && isRow(c.b)));

/** { failed: true } or { failed: false, results: [{ platform, data }] }: one answer for each shared platform, or none at all. */
export async function loadComparisons(api, { shared }) {
  try {
    const results = await Promise.all(shared.map(async ({ platform, a, b }) => ({ platform, data: await api('GET', `${PATH}?${new URLSearchParams({ a, b })}`) })));
    return results.every(r => usable(r.data)) ? { failed: false, results } : { failed: true };
  } catch {
    return { failed: true };
  }
}

/** { ok: true }, or { ok: false, message }: the server's own sentence when it refused the numbers, else the plain one. */
export async function saveNumbers(api, postId, body) {
  try {
    await api('POST', `${PATH}/${encodeURIComponent(postId)}/numbers`, body);
    return { ok: true };
  } catch (err) {
    const refused = err?.status >= 400 && err.status < 500 && typeof err.message === 'string' && err.message;
    return { ok: false, message: refused || STRINGS.results.same.add.saveFailed };
  }
}
