// R4-W1 Q7: the most common stored errors (posts.last_error, jobs.last_error) as "what happened · what to try · one button".
// The patterns follow the app's own error texts (src/publishing/*.js, src/core/*, src/cloud/*) and the counts in the live
// database on 5 Nov 2026. An error that matches nothing returns null, and the page keeps printing the original text.
// No imports, no side effects: used by the Posts table (views/publishing.js) and by Node tests. UI text is simple English.

const video = ({ contentId }) => (contentId ? { label: 'Open the video', href: `#/studio/${contentId}` } : null);
const page = (label, href) => () => ({ label, href });

// First match wins: a quota error also says "Provider returned HTTP 429", so the quota rule comes before the busy rule.
const RULES = [
  { code: 'facebook_too_long', test: /longer than a Facebook Reel/i,
    what: 'Facebook takes Reels of 90 seconds at most, and this video is longer.',
    tryThis: 'Make the 90 second Facebook version on the video page, watch it and press "Facebook version looks good", then press Retry.', button: video }, // R4-W1 review fix (F5)
  // One post of a video per platform: the words of otherPostRefusal in src/publishing/post-check.js.
  { code: 'other_post', test: /another post of this video/i,
    what: 'Nothing was sent: another post of this video is on this platform, or may be.',
    tryThis: 'Settle that post first. If the video is already there, press Cancel on this post; if it is not, press Retry.', button: video },
  // R4-W1 review fix (F5): what Retry says next, thrown by publishFacebookGuard in src/publishing/publisher.js.
  { code: 'facebook_not_confirmed', test: /Facebook version is ready but creator has not confirmed/i,
    what: 'The Facebook version is made, but you have not confirmed it yet.',
    tryThis: 'Watch it on the video page, press "Facebook version looks good", then press Retry.', button: video },
  { code: 'approval_changed', test: /approval .*(revoked|replaced)/i,
    // W0.4 F6: when the text carries the reason (and the platform that held it), the reason is shown.
    what: (text) => {
      const why = /revoked or replaced: (.+)$/.exec(text)?.[1];
      return why ? `The approval for this post was cancelled (${why}), so nothing was sent.` : 'The approval for this post was cancelled or replaced, so nothing was sent.';
    },
    tryThis: 'Approve the current version of the video, then publish it again.', button: video },
  // A news post whose sources only could not be opened (nothing gone or changed): the new words and the old "0 removed, 0 changed".
  { code: 'sources_unchecked', test: /^Held: (\d+ source\(s\) could not be checked\.|0 source\(s\) removed, 0 changed, \d+ could not be checked)/i,
    what: 'Nothing was sent: the app could not open some news sources to check them.',
    tryThis: 'Open each source link on the post. If it still says what the slides say, approve again.', button: null },
  { code: 'source_gone', test: /^Held: \d+ source page\(s\) no longer online/i,
    what: 'Nothing was sent: a page this news post is based on is no longer online.',
    tryThis: 'Add another page that says the same: Ideas, More tools, Add URL. Then make a new post from it.', button: null },
  { code: 'source_changed', test: /^Held: \d+ source page\(s\) changed/i,
    what: 'Nothing was sent: a page this news post is based on changed.',
    tryThis: 'Fix the slides. In Ideas, More tools, Evidence, press "Flag…" beside the source and save it as "active". Then approve again.', button: null },
  { code: 'held_after_approval', test: /^Held:/i,
    what: 'Publishing was paused because something changed after you approved.',
    tryThis: 'Open the video, look at the Checks tab and approve it again.', button: video },
  { code: 'missed_slot', test: /Missed its slot/i,
    // W0.4 F2: the words of src/publishing/miss-reason.js say which cause it was.
    what: (text) => {
      if (/while trying again after/i.test(text)) return 'The platform refused the video, and the automatic later try came after the planned time.';
      if (/busy sending another video/i.test(text)) return 'The app was busy sending another video at the planned time, so this post started too late.';
      if (/behind another job/i.test(text)) return 'The app was busy with another job at the planned time, so this post started too late.';
      if (/computer asleep or off\)/i.test(text)) return 'The PC was off or asleep at the planned time.';
      if (/its approval was revoked/i.test(text)) return 'The approval was cancelled before the planned time, so nothing was sent.';
      return 'The PC was off, asleep or offline at the planned time.';
    },
    tryThis: 'Press Retry to publish it now.', button: null },
  { code: 'network', test: /Network error calling|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i,
    what: 'The PC could not reach the platform. The internet may be down.',
    tryThis: 'Check the internet, then press Retry.', button: null },
  // 9 Dec: Instagram took the upload but its processing ended in ERROR (it gives no reason); the job tries again later.
  { code: 'instagram_processing', test: /Instagram could not process the video/i,
    what: 'Instagram took the upload but could not process the video file.',
    tryThis: 'The app tries again later. If it fails again, check the file: H.264 video, AAC sound, 23 to 60 fps, under 300 MB.', button: video },
  // Instagram fetches pictures and videos from the app's temporary link; Meta's Hindi words were stored before 9 Dec.
  { code: 'instagram_download', test: /Instagram (could not download|took too long to download)|मीडिया डाउनलोड|टाइमआउट/i,
    what: 'Instagram could not fetch a picture or video from the app\'s temporary link.',
    tryThis: 'Keep the PC online and the app open, then press Retry. It goes on from where it stopped.', button: null },
  { code: 'instagram_refused', test: /Instagram (container creation failed|could not process|did not take)/i,
    what: 'Instagram did not accept the video.',
    tryThis: 'Check it is a vertical video under 90 seconds and try again. If it keeps failing, upload it by hand from the export.', button: video },
  { code: 'ai_quota', test: /insufficient_quota|no credit left|exceeded your current quota|\bAI quota\b/i,
    what: 'The AI service has no credit or free quota left.',
    tryThis: 'Add credit with the AI provider, or choose another AI in Settings.', button: page('Open AI settings', '#/setup?tab=ai') },
  { code: 'ai_busy', test: /Provider returned HTTP \d+|high demand/i,
    what: 'The AI service is busy or did not answer.',
    tryThis: 'Wait a few minutes and try again.', button: null },
  { code: 'disk_full', test: /disk is nearly full|ENOSPC|no space left/i,
    what: 'The disk is almost full.',
    tryThis: 'Free some space (old renders, Downloads), then press Retry.', button: page('Open Operations', '#/setup?tab=operations') },
  { code: 'secret_store', test: /secret store|DPAPI/i,
    what: 'Windows could not read a saved key or token.',
    tryThis: 'Save the key again in Settings, under Secrets.', button: page('Open Secrets', '#/setup?tab=secrets') },
];

export const PLAIN_ERROR_CODES = Object.freeze(RULES.map((r) => r.code));

/**
 * { code, what, tryThis, button: { label, href } | null } for a stored error text, or null when we have no plain version.
 * `contentId` lets the button open the video. A retry-able error has no button: the Retry button is already on the row.
 */
export function plainError(message, { contentId = null } = {}) {
  const text = String(message ?? '');
  const rule = text ? RULES.find((r) => r.test.test(text)) : null;
  return rule ? { code: rule.code, what: typeof rule.what === 'function' ? rule.what(text) : rule.what, tryThis: rule.tryThis, button: rule.button ? rule.button({ contentId }) : null } : null;
}

/** The " (Meta code -2/2207003)" an Instagram refusal ends with: kept in the technical details, left out when judging whether the words are readable. */
export const withoutMetaCode = (text) => String(text ?? '').replace(/ \(Meta code -?\d+(?:\/\d+)?\)/g, '');
