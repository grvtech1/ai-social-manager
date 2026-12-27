// App v5 Post screen: what a live post's row can show from what the app already holds. Pure: no DOM, no network.
import { ageText } from '../../../v2/features/inbox/inbox.model.js';
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';

const H = CHECK_POST.head;
const webUrl = (u) => (/^https?:\/\//i.test(String(u ?? '')) ? String(u) : '');

/** raw = GET /api/analytics/observations/:postId .raw, newest first. '' when the app has no count. */
function viewsText(raw, now) {
  const row = raw.find((r) => r.metric === 'views') ?? raw.find((r) => r.metric === 'plays');
  const n = Number(row?.value);
  const age = ageText(row?.collected_at, now);
  if (!row || row.value === null || !Number.isFinite(n) || !age) return '';
  return fmt(H.numbers, { views: n === 1 ? H.views.one : fmt(H.views.many, { n: n.toLocaleString('en-IN') }), age });
}

/** The published posts: the ones whose numbers are asked for. */
export const liveIds = (posts) => (posts ?? []).filter((p) => p.state === 'published').map((p) => p.id);

/** { [postId]: { url, numbers } } for the published posts. observations = { [postId]: raw rows }. */
export function liveFacts(posts, observations = {}, now = Date.now()) {
  return Object.freeze(Object.fromEntries((posts ?? []).filter((p) => p.state === 'published')
    .map((p) => [p.id, Object.freeze({ url: webUrl(p.remote_url), numbers: viewsText(observations[p.id] ?? [], now) })])));
}
