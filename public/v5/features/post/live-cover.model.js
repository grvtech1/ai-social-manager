// A new cover on a post that is live already. Pure. The server (src/publishing/publisher.js applyPostCover) takes it for a YouTube or Facebook post
// the app published itself, and only the cover that is chosen now for the video of that post: the list of posts names it and has its picture.
import { ownFile } from '../../core/own-path.js';
import { STRINGS } from '../../strings/en.js';

const TAKES = Object.freeze(['youtube', 'facebook']);
const isOut = (post) => post?.state === 'published';

/**
 * The live posts of this video whose cover the app can change: [{ id, platform, name, current }], in the order of "Your posts" (states.model.js).
 * current: it shows the video as it is now. Made again since, the covers on this page belong to the newer one and never go on that post.
 */
export function coverPosts(detail, states = []) {
  const shown = states.map((s) => (detail?.posts ?? []).find((p) => p.id === s.postId)).filter(Boolean);
  const madeFrom = (post) => (detail.approvals ?? []).find((a) => a.id === post.approval_id)?.render_id;
  return Object.freeze(shown.filter((p) => TAKES.includes(p.platform) && isOut(p) && p.mode !== 'manual' && p.remote_id)
    .map((p) => Object.freeze({ id: p.id, platform: p.platform, name: STRINGS.post.platform[p.platform], current: Boolean(detail.render?.id) && madeFrom(p) === detail.render.id })));
}

export const onInstagram = (detail) => (detail?.posts ?? []).some((p) => p.platform === 'instagram' && isOut(p));

/** What GET /api/posts says about one post: the cover that would go ({ ...post, choice, url, same }), null = none is chosen, undefined = not known. */
export function coverToSend(rows, post) {
  const row = Array.isArray(rows) ? rows.find((r) => r?.id === post.id) : undefined;
  if (!row) return undefined;
  const cover = row.chosenCover;
  if (!row.canApplyCover || !cover?.choice || !ownFile(cover.url)) return null;
  return Object.freeze({ ...post, choice: cover.choice, url: cover.url, same: row.cover === 'set' && row.coverId === cover.id });
}
