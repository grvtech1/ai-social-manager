/**
 * describeStatus(item, jobs, now) — pure function, no side effects, no DOM access.
 *
 * Returns { line1: string, line2: string, tone: string } for the two-line status block
 * shown on the Home in-progress cards and the Video detail page.
 *
 *   line1 — short current state, shown bold (e.g. "Writing your script…")
 *   line2 — what to do / why it is waiting (grey)
 *   tone  — '' | 'info' | 'warn' | 'good' | 'bad'
 *
 * item   — a content_items row (state, state_reason, …)
 * jobs   — array of job rows for this item (type, status, run_after, idempotency_key, last_error)
 * now    — Date object (default = new Date()); pass explicitly in tests
 */

// Human-readable sentences for each job type (running or queued).
const JOB_RUNNING = Object.freeze({
  'content.script':      'Writing your script…',
  'content.render':      'Rendering your video…',
  'content.qc':          'Checking the video…',
  'content.preview':     'Making a preview…',
  'content.storyboard':  'Building the storyboard…',
  'content.scene':       'Regenerating that scene…',
  'content.edit_chat':   'Applying your edit…',
  'content.fb_version':  'Making the Facebook version…',
  'content.stock_autopick': 'Picking B-roll clips…',
  'voice.transliterate': 'Preparing the voice text…',
  'voice.dispatch':      'Starting AI voice…',
  'voice.poll':          'Making your AI voice…',
  'voice.candidates.join': 'Choosing the best voice take…',
  'ideas.refill':        'Finding new ideas…',
  'ai.compare':          'Comparing AI results…',
  'takes.from_recording':'Processing your recording…',
  'takes.transcribe':    'Transcribing your recording…',
  'takes.plan':          'Planning the edit…',
  'takes.join':          'Joining the edit…',
  'editor.first-edit':   'Making the first edit…',
  'takes.face':          'Scanning for faces…',
});

// Which job types run on Kaggle and take about 25 min.
const KAGGLE_JOBS = new Set(['voice.dispatch', 'voice.poll']);

/**
 * Format a Date as "h:mm am/pm" in the user's local time zone.
 * Avoids IST-specific code: the browser's own locale is used.
 */
function fmtTime(date) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

export function describeStatus(item, jobs = [], now = new Date()) {
  if (!item) return { line1: '—', line2: '', tone: '' };

  const active = (jobs ?? []).filter((j) => ['queued', 'running'].includes(j.status));
  const failed = (jobs ?? []).filter((j) => j.status === 'failed' || j.status === 'paused');

  // ── Worker stopped ──
  if (active.length > 0) {
    const job = active[0];

    // Quota-deferred: the idempotency key starts with "quota:" and run_after is in the future
    const isQuota = (job.idempotency_key ?? '').startsWith('quota:') ||
                    (job.payload_json && (() => { try { return JSON.parse(job.payload_json).quotaWaits > 0; } catch { return false; } })());
    if (isQuota && job.run_after && new Date(job.run_after) > now) {
      const retryAt = fmtTime(new Date(job.run_after));
      return {
        line1: 'Waiting for the free AI limit to reset.',
        line2: `Tries again at ${retryAt}.`,
        tone: 'warn',
      };
    }

    const isKaggle = KAGGLE_JOBS.has(job.type);
    const label = JOB_RUNNING[job.type] ?? 'Working…';
    const queued = job.status === 'queued';
    return {
      line1: label,
      line2: queued
        ? (isKaggle ? 'Waiting in line — Kaggle takes about 25 min once it starts.' : 'Waiting in line.')
        : (isKaggle ? 'Running on Kaggle — about 25 min total.' : 'Updates automatically.'),
      tone: 'info',
    };
  }

  // ── Failed / paused job ──
  if (failed.length > 0) {
    const j = failed[0];
    const reason = item.state_reason ?? j.last_error ?? '';
    return {
      line1: 'Something went wrong.',
      line2: reason ? `${reason} — try again.` : 'See error details, then try again.',
      tone: 'bad',
    };
  }

  // ── State-based descriptions ──
  const s = item.state ?? '';
  switch (s) {
    case 'idea':
      return { line1: 'Idea saved.', line2: 'Open Ideas to plan this video.', tone: '' };
    case 'researched':
      return { line1: 'Research done.', line2: 'Write the script next.', tone: '' };
    case 'scripted':
      return { line1: 'Script ready.', line2: 'Upload a recording or use AI voice.', tone: '' };
    case 'rendered':
      return { line1: 'Preview ready.', line2: 'Watch it, then approve or send back.', tone: 'info' };
    case 'review_required':
      return { line1: 'Review needed.', line2: item.state_reason ?? 'Approve to schedule, or reject to revise.', tone: 'warn' };
    case 'approved':
      return { line1: 'Ready to post.', line2: 'Schedule it or publish now.', tone: 'good' };
    case 'scheduled':
      return { line1: 'Scheduled.', line2: 'Publishing is on the calendar.', tone: 'good' };
    case 'uploading':
      return { line1: 'Uploading…', line2: 'The video is being uploaded.', tone: 'info' };
    case 'published':
      return { line1: 'Published.', line2: 'Check your numbers in Stats.', tone: 'good' };
    case 'rejected':
      return { line1: 'Rejected.', line2: item.state_reason ?? 'Edit the script or recording, then start again.', tone: 'bad' };
    case 'failed':
      return { line1: 'Failed.', line2: item.state_reason ? `${item.state_reason} — try again.` : 'See the error in Videos, then try again.', tone: 'bad' };
    case 'cancelled':
      return { line1: 'Cancelled.', line2: '', tone: '' };
    default:
      return { line1: String(s).replace(/_/g, ' '), line2: '', tone: '' };
  }
}

// The boxes of one page must not say the same failure twice. A message counts as already said when the start of it (the first 80 characters:
// the page keeps only the first 160 of a failure) is inside a line already on the page or inside a box kept before it. A short message (under
// 20 characters, like "voice") is a repeat only when it is the whole of what was said, never when it is a word inside another sentence.
const MIN_PROBE = 20;
const isShown = (said, text) => {
  const whole = String(text ?? '').trim();
  const probe = whole.slice(0, 80);
  return probe !== '' && said.some((s) => (whole.length >= MIN_PROBE ? String(s ?? '').includes(probe) : String(s ?? '').trim() === whole));
};
export function unrepeated(shown, items, messageOf = (x) => x) {
  return items.reduce((kept, it) => (isShown([...shown, ...kept.map(messageOf)], messageOf(it)) ? kept : [...kept, it]), []);
}
