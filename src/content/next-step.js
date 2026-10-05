// The one thing to do next for a video, in plain words: who acts (you, the app, or nobody) and
// what exactly, so the Studio never leaves you reading state names and check lists to find out.

const STATE_LABELS = Object.freeze({
  idea: 'idea', researched: 'idea researched', scripted: 'script ready', rendered: 'rendered',
  review_required: 'ready for your review', approved: 'approved', scheduled: 'scheduled', uploading: 'uploading',
  published: 'published', rejected: 'rejected', failed: 'failed', cancelled: 'cancelled', expired: 'expired',
});

/** A state as plain words ("review_required" → "ready for your review"). */
export const stateLabel = (state) => STATE_LABELS[state] ?? String(state ?? '').replace(/_/g, ' ');

const PLATFORMS = { youtube: 'YouTube', instagram: 'Instagram' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * { who: 'you' | 'app' | 'done', text, action? } for one video. `action` names the Studio button
 * that does it (record, approve, export, manual, numbers, regen).
 */
export function nextStep({ item, render = null, qc = null, jobs = [], posts = [], due = [], estimate = null, mode = 'export_only' }) {
  const waiting = /^Waiting for (.+)$/.exec(item.state_reason ?? '');
  if (waiting) {
    const what = waiting[1].replace(/^your /, '');
    const length = estimate ? ` The script runs about ${estimate.seconds} s at your pace.` : '';
    return { who: 'you', text: `Record your ${what}: "Record voice / camera" (or upload it under "Presenter & clips").${length}`, action: 'record' };
  }
  const working = jobs.find((j) => ['queued', 'running'].includes(j.status));
  if (working || item.state === 'rendered') {
    const what = working?.type === 'content.render' ? 'Rendering the video' : item.state === 'rendered' || working?.type === 'content.qc' ? 'Running the quality checks on the new render' : 'Working on it';
    return { who: 'app', text: `${what}. Nothing to do until it is ready for review.` };
  }
  switch (item.state) {
    case 'review_required': {
      if (!qc || (render && qc.render_id !== render.id)) return { who: 'app', text: 'Running the quality checks on the new render.' };
      const fail = qc.checks.find((c) => c.status === 'fail');
      if (fail) return { who: 'you', text: `Fix first: ${fail.label}. ${fail.detail} ${fail.fix ?? ''}`.trim(), action: 'fix' };
      const open = qc.checks.filter((c) => c.status === 'warn' || c.status === 'manual').length;
      return { who: 'you', text: open ? `Watch the video, tick the ${plural(open, 'check')} and approve.` : 'Watch the video and approve.', action: 'approve' };
    }
    case 'approved':
      return mode === 'export_only'
        ? { who: 'you', text: 'Export the package, upload it to YouTube and Instagram, then "Record manual post" with each link.', action: 'export' }
        : { who: 'you', text: 'Publish it, or export the package and upload it yourself.', action: 'publish' };
    case 'scheduled':
      return { who: 'app', text: 'Scheduled: it is published at the planned time.' };
    case 'published': {
      const open = due.find((d) => d.label);
      if (open) return { who: 'you', text: `Type the ${open.label} numbers of the ${PLATFORMS[open.platform] ?? open.platform} post (Analytics → Numbers due).`, action: 'numbers' };
      const missing = Object.keys(PLATFORMS).filter((p) => !posts.some((x) => x.platform === p));
      if (missing.length) return { who: 'you', text: `Posted. Not yet recorded on ${missing.map((p) => PLATFORMS[p]).join(' and ')}: upload it there too, then "Record manual post".`, action: 'manual' };
      return { who: 'done', text: 'Posted on both platforms. The app asks for the next numbers when they are due.' };
    }
    case 'failed':
      return { who: 'you', text: `Something failed${item.state_reason ? `: ${item.state_reason}` : ''}. Try "Regenerate…" → render, or see Operations.`, action: 'regen' };
    case 'scripted':
    case 'researched':
      return { who: 'app', text: 'The script is ready; the render starts shortly.' };
    default:
      return { who: 'done', text: `This video is ${stateLabel(item.state)}.` };
  }
}
