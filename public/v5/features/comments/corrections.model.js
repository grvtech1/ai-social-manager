// App v5 Comments, tool "Corrections": the server's correction as the screen shows it. Pure.
import { COM } from '../../strings/en.comments.js';

const F = COM.fix;
/** The statuses the server knows, and where each can go. */
export const STEPS = Object.freeze({
  review_required: Object.freeze([['applied', F.done], ['dismissed', F.drop]]),
  applied: Object.freeze([['review_required', F.open]]),
  dismissed: Object.freeze([['review_required', F.open]]),
});

/**
 * The server's draft text, fit to paste: its long dashes become full stops, and the note to him that stands inside the
 * Instagram text is taken out (it is said beside it instead, so it never lands in a caption).
 */
export const clean = (text) => String(text ?? '')
  .replace(/\s*\(edit the caption in the Instagram app[^)]*\)\s*$/i, '')
  .replace(/\s+[\u2013\u2014]\s+/g, '. ')
  .replace(/([.!?])\.+/g, '$1')
  .trim();

export function copyTexts(draft = {}) {
  return [
    { key: 'pinned', label: F.pinned, text: clean(draft.pinnedComment) },
    { key: 'youtube', label: F.youtube, text: clean(draft.youtubeDescriptionNote) },
    { key: 'instagram', label: F.instagram, text: clean(draft.instagramCaptionNote), note: F.igNote },
    { key: 'follow', label: F.follow, text: clean(draft.followUpTopic) },
  ].filter((t) => t.text);
}

const https = (url) => (/^https:\/\//.test(String(url ?? '')) ? url : null);

export function correctionOf(row) {
  const status = STEPS[row.status] ? row.status : 'review_required';
  return Object.freeze({
    id: row.id,
    claim: String(row.claim_text ?? ''),
    reason: String(row.reason ?? ''),
    status,
    videos: (row.affected ?? []).map((a) => ({
      id: a.contentId,
      title: String(a.title ?? ''),
      links: (a.posts ?? []).map((p) => ({ platform: p.platform, url: https(p.remote_url) })).filter((l) => l.url),
    })),
    texts: copyTexts(row.draft ?? {}),
    advise: Boolean(row.draft?.unpublishAdvice),
  });
}
