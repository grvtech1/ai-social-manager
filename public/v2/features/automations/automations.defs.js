// R4-V2 P6-CAL: the routines the scheduler really runs, as data. Source of truth: src/jobs/scheduler.js (the times and the settings that gate
// each job) and src/web/api-core.js (which jobs the server lets him start by hand). A routine the scheduler does not have is not listed.
// The words (names, sentences) are in strings/en.js block `automations`; this file holds no sentence.

/** The jobs POST /api/jobs/run/:type accepts (src/web/api-core.js). */
export const RUNNABLE = Object.freeze(['research.run', 'report.weekly', 'ops.backup', 'ops.prune', 'accounts.refresh', 'community.fetch', 'experiments.analyze', 'planning.autodraft', 'export.weekly_bundle', 'research.youtube', 'research.revisit', 'research.recap', 'learning.update']);

const daily = (...times) => ({ kind: 'daily', times });
const after = (hhmm, minutes) => {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

// schedule(settings) -> { kind: 'daily', times } | { kind: 'weekly', day, time } | { kind: 'poll', minutes } | { kind: 'slot' }
// control: how he switches it, or null (no switch: it follows the daily-routines pause)
//   { source: 'setting', path, count? }  count = the number to switch ON with when the default is 0 (a count setting: 0 is off)
//   { source: 'pause', component }       On means "not paused"
export const DEFS = Object.freeze([
  { id: 'research', types: ['research.run', 'research.youtube', 'research.revisit', 'research.trending', 'research.recap'], run: 'research.run', schedule: (s) => daily(s.research.dailyTime), control: null },
  { id: 'scripts', types: ['planning.autodraft'], run: 'planning.autodraft', schedule: (s) => daily(after(s.research.dailyTime, 20)), control: { source: 'setting', path: ['production', 'autoDraftDaysAhead'], count: 2 } },
  { id: 'imageposts', types: ['imagepost.autodraft'], run: null, schedule: (s) => daily(after(s.research.dailyTime, 55)), control: { source: 'setting', path: ['imagePosts', 'autoDraftPerDay'], count: 1 } },
  { id: 'brief', types: ['brief.daily'], run: null, schedule: () => daily('09:00'), control: null },
  { id: 'comments', types: ['community.fetch'], run: 'community.fetch', schedule: () => daily('09:00', '18:00'), control: { source: 'setting', path: ['community', 'fetchComments'] } },
  { id: 'dm', types: ['community.keyword_dm'], run: null, schedule: (s) => ({ kind: 'poll', minutes: s.community.keywordDm?.pollMinutes ?? 5 }), control: { source: 'setting', path: ['community', 'keywordDm', 'enabled'] } },
  { id: 'numbers', types: ['analytics.tracked_refresh', 'analytics.numbers_reminder'], run: null, schedule: () => daily('07:00', '20:00'), control: null },
  { id: 'experiments', types: ['experiments.analyze'], run: 'experiments.analyze', schedule: () => daily('08:00'), control: null },
  { id: 'report', types: ['report.weekly'], run: 'report.weekly', schedule: (s) => ({ kind: 'weekly', day: s.analytics.weeklyReportDay, time: s.analytics.weeklyReportTime }), control: null },
  { id: 'bundle', types: ['export.weekly_bundle'], run: 'export.weekly_bundle', schedule: (s) => ({ kind: 'weekly', day: s.export.weeklyBundleDay, time: s.export.weeklyBundleTime }), control: { source: 'setting', path: ['export', 'weeklyBundle'] } },
  { id: 'accounts', types: ['accounts.refresh'], run: 'accounts.refresh', schedule: () => daily('06:00'), control: null },
  { id: 'backup', types: ['ops.backup', 'ops.prune'], run: 'ops.backup', schedule: (s) => daily(s.backup.dailyTime), control: null },
  // Publishing is not started by the scheduler: a post's own job runs at its time. Its only switch is the publishing pause.
  { id: 'publish', types: ['publish.post', 'publish.reconcile'], run: null, scheduler: false, schedule: () => ({ kind: 'slot' }), control: { source: 'pause', component: 'publishing' } },
]);

/** The 4 groups a phone folds the routines into (a PC shows them open). Every routine is in exactly one. */
export const GROUPS = Object.freeze([
  { id: 'ideas', ids: Object.freeze(['research', 'scripts', 'imageposts', 'brief']) },
  { id: 'community', ids: Object.freeze(['comments', 'dm']) },
  { id: 'numbers', ids: Object.freeze(['numbers', 'experiments', 'report', 'bundle']) },
  { id: 'keeping', ids: Object.freeze(['accounts', 'backup', 'publish']) },
]);
