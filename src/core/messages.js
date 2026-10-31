/**
 * User-facing server messages — plain English only.
 *
 * Import from here whenever you need a string that will reach the browser:
 *   - AppError / invalid() / conflict() messages shown as API error text
 *   - content_items.state_reason strings
 *   - next-step text (src/content/next-step.js)
 *   - job failure / waiting reasons shown in the status line
 *
 * Keep every string below 100 characters so it fits in the two-line status block.
 */

// ---------------------------------------------------------------------------
// next-step.js messages (shown in the studio next-step panel)
// ---------------------------------------------------------------------------
export const NEXT_STEP = Object.freeze({
  // Recording needed
  record: (what, lengthNote) =>
    `Record ${what} — use the "Record voice / camera" button or upload in "Layout & media".${lengthNote}`,
  recordLengthNote: (seconds) => ` Script is about ${seconds} s; leave pauses in your timing.`,

  // Worker / queue
  workerPaused: 'A job is queued but the worker is paused or stopped. Resume it in Operations.',
  workerCancelling: 'A timed-out job is cleaning up. Open Operations — the next job is waiting.',

  // Job running (used by the server-side next-step; the client uses status.js)
  jobRunning: (type, queued) => {
    const LABEL = {
      'content.render': 'Rendering your video',
      'content.qc':     'Running the quality check on the new render',
      'content.script': 'Writing your script',
    };
    const label = LABEL[type] ?? 'Working on this video';
    return `${label}${queued ? ' (queued)' : ''}. The page updates by itself.`;
  },

  // Platform / post states
  platformUploading: (platform, state) =>
    `${platform}: ${state}. Open Publishing, check on the platform, then retry — publish was not confirmed.`,
  platformScheduled: (platform) =>
    `${platform} is scheduled; publish was not confirmed yet. Check the time in Publishing.`,
  platformIssue: (platform, state, hint) =>
    `${platform} has an issue: ${state}. ${hint ?? 'Open Publishing, inspect the post, then retry.'}`,

  // Review states
  qcPending: 'Run the quality check before approving.',
  qcFixRequired: (label, detail, fix) => `Fix this first: ${label}. ${detail} ${fix ?? ''}`.trim(),
  qcOverridable: (count) => `${count} check${count === 1 ? '' : 's'} have issues. Fix them, or choose "I like it — publish anyway" in Quality checks with a reason.`,
  qcFailed: 'Quality report failed. Open QC to see the findings and run it again.',
  qcApprove: (open) => open ? `Watch the video, tick ${open} check${open === 1 ? '' : 's'}, then approve.` : 'Watch the video, then approve.',

  // Published
  publishedMissing: (platforms) =>
    `${platforms} not recorded as published. Upload the approved package, then use "Record manual post" or open Publishing.`,
  publishedNumbers: (platform, label) =>
    `Add ${platform} post ${label} numbers (Stats → Numbers due).`,
  publishedDone: 'All platforms recorded as published. Number check-ins will appear when they are due.',

  // Approved
  approvedReviewRequired: 'Requirements changed. Edit and save a new version, make a preview, then approve.',
  approvedExportOnly: (platforms) =>
    `Export the package, upload it to ${platforms}, then add the link for each post.`,
  approvedDisabledPlatforms: (platforms) =>
    `Enable ${platforms} in Settings for automatic publishing, or export manually.`,
  approvedMissingAccounts: (platforms) =>
    `Connect ${platforms} in Publishing. You can also export manually now.`,
  approvedPublish: 'Publish the approved version, or export the package and upload it yourself.',

  // Scheduled / uploading
  scheduledCheck: 'Open Publishing to check the scheduled or uploading post. Publish was not confirmed.',

  // Rendered
  renderQcFirst: 'Preview is ready; run the quality check before reviewing.',

  // Failed
  failed: (reason) =>
    `Something went wrong${reason ? `: ${reason}` : ''}. See the job error, then try again.`,

  // AI Edit
  aiEditWaiting: (count) =>
    `${count} line${count === 1 ? '' : 's'} not matched to a take yet. Skip them or record again and assign — AI Edit is waiting.`,

  // Scripted
  scriptedRender: 'Script and inputs are ready. Make a preview.',

  // Idea / researched
  needsScript: 'No script job is active. Write the script to continue.',

  // Default
  stateDefault: (state) => `This video is ${state}.`,
});

// ---------------------------------------------------------------------------
// compare-store.js / compare.js messages
// ---------------------------------------------------------------------------
export const COMPARE = Object.freeze({
  notFound: 'AI comparison not found.',
  alreadyDecided: 'This comparison already has a result.',
  alreadyDecidedHint: 'Start a new comparison.',
  stillRunning: 'The comparison is still running — wait for the results.',
  failedRun: (error) => `This comparison failed: ${error ?? ''}`,
  resultNotFound: (label) => `No result named "${String(label).slice(0, 40)}" in this comparison.`,
  resultEmpty: (label) => `"${label}" produced nothing — pick another option, or choose "None of these".`,
  noTaskForType: (task) => `No AI comparison exists for "${String(task).slice(0, 40)}".`,
  thirdPartyWarning: 'OpenRouter free models are a third-party service: your text goes via their server to the model.',
  tooFew: (need, have) => `Need at least ${need} AI options for a comparison, but only ${have} are available.`,

  // Scoreboard text (shown in Setup → AI)
  scoreboardNotEnoughData: (name, runs, min) => `${name}: not enough data yet (${runs}/${min} comparisons).`,
  scoreboardNoWinner: (name) => `${name}: no AI has won yet (all "none of these" or failed).`,
  scoreboardWinner: (name, label, wins, total) => `${name}: ${label} is winning ${wins}/${total}.`,
});

// ---------------------------------------------------------------------------
// full-ai.js messages
// ---------------------------------------------------------------------------
export const FULL_AI = Object.freeze({
  laptopOnly: 'AI voice video must be started from your laptop, not from a phone.',
});

// ---------------------------------------------------------------------------
// Why-views (analytics verdict text — shown in My Videos cards)
// ---------------------------------------------------------------------------
export const WHY_VIEWS = Object.freeze({
  earlyViews: 'Only views so far. Whether viewers stayed (3-second swipe, watch percentage) comes in 24–72 hours.',
  noNumbers: 'Numbers not received yet.',
  opening_both: (skip, stayed) => `Opening lost viewers: ${skip}% swiped in the first 3 seconds and only ${stayed}% stayed.`,
  opening_skip: (skip) => `Opening lost viewers: ${skip}% swiped in the first 3 seconds.`,
  opening_stayed: (stayed) => `Opening lost viewers: only ${stayed}% stayed.`,
  middle: (pct) => `Viewers stayed but left early: average watch was only ${pct}. The middle felt slow or thin.`,
  good: (pct, views) => `Viewers stayed and watched (${pct}), and the platform pushed it to more people (${views} views). Make more like this.`,
  held: (pct, batch) => `Viewers stayed and watched (${pct}), but it has only reached ~${batch} people so far. Give it a share or comment prompt, and a day.`,
  mixed: 'Mixed results. Sharpen the opening: put the viewer's benefit or the most surprising fact in the first line.',
});
