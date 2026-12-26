// Local scheduler. Runs only while this app is running: anything that falls due while the PC
// is asleep or off is caught up once on the next tick (daily jobs are keyed by date, so a
// catch-up never runs twice). Publishing has its own missed-slot policy (see publisher.js).
import fs from 'node:fs';
import { enqueue, RECONCILE_MAX_ATTEMPTS, recoverExpiredLeases, resumePaused } from './queue.js';
import { getOps } from '../core/settings.js';
import { paths } from '../config.js';
import { MIN_FREE_BYTES } from '../ops/prune.js';
import { isRecapWindow } from '../research/recap.js';
import { trendSlot } from '../research/trending.js';
import { catchUpSnapshots } from '../analytics/snapshots.js';
import { ensureLiveExperiments } from '../learning/experiments-live.js';
import { reviveOrphanBatches } from '../cloud/batches.js';
import { reviveClipRuns } from '../cloud/ai-clips.js';
import { askAgainAboutYouTube } from '../publishing/youtube-recheck.js';
import { addDaysToDateStr, localDate, localTime, localWeekday, nowIso } from '../core/util.js';

const TICK_MS = 30_000;
const SLEEP_GAP_MS = 3 * 60_000;
const CATCH_UP_MS = 10 * 60_000;
const LOW_DISK_EVERY_MS = 6 * 3600_000;

function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function createScheduler({ db, getSettings, log, liveJobs = () => [],onRecovered = null, statfs = fs.statfsSync, minFree = MIN_FREE_BYTES }) {
  let timer = null;
  let lastOpsState = null;
  let lastCatchUp = 0;
  let experimentsMade = false;

  function shortOfRoom() {
    try {
      const d = statfs(paths.data);
      return Number(d.bavail) * Number(d.bsize) < minFree;
    } catch {
      return false; // this system cannot say
    }
  }

  function daily(type, key, payload = {}) {
    enqueue(db, { type, payload, idempotencyKey: key, maxAttempts: 2 });
  }

  function tick() {
    const now = new Date();
    try {
      const prev = db.get('SELECT last_tick_at FROM heartbeats WHERE id = 1');
      if (prev && now.getTime() - new Date(prev.last_tick_at).getTime() > SLEEP_GAP_MS) {
        const gapMin = Math.round((now.getTime() - new Date(prev.last_tick_at).getTime()) / 60_000);
        log.warn(`scheduler was not running for ${gapMin} min (PC asleep, off, or app stopped) — catching up due work once`);
        db.audit('scheduler', 'sleep_gap', null, { from: prev.last_tick_at, to: now.toISOString(), minutes: gapMin });
      }
      db.run('INSERT INTO heartbeats (id, last_tick_at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET last_tick_at = excluded.last_tick_at', now.toISOString());

      // The job the worker is running is alive, even if the PC slept past its lease.
      const { needsReconciliation, requeued, stopped } = recoverExpiredLeases(db, now, { exclude: liveJobs() });
      if(onRecovered)Promise.resolve(onRecovered(needsReconciliation)).catch((err)=>log.warn('Veo recovery needs attention',{error:String(err.message).slice(0,200)}));
      if (stopped) log.warn(`stopped ${stopped} job(s) that kept being interrupted (start them from the job when ready)`);
      for (const job of needsReconciliation) {
        if (job.type === 'publish.post') {
          db.run("UPDATE posts SET state = 'needs_reconciliation', last_error = 'Interrupted mid-publish', updated_at = ? WHERE id = ? AND state = 'uploading'", nowIso(), job.payload.postId);
          enqueue(db, { type: 'publish.reconcile', payload: { postId: job.payload.postId }, maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `reconcile:${job.id}` });
        }
      }
      if (requeued) log.info(`re-queued ${requeued} interrupted job(s)`);
      // A cloud batch left collecting with no dispatch job (a broken chain) is picked up again.
      const revived = reviveOrphanBatches(db);
      if (revived) log.info(`cloud: ${revived} waiting batch(es) picked up again`);
      // An AI clip run whose next step was lost gets a check (it moves on, ends, or finishes its clean-up).
      const clipRuns = reviveClipRuns(db);
      if (clipRuns) log.info(`AI clips: ${clipRuns} run(s) checked again`);

      const ops = getOps(db);
      const opsKey = `${ops.emergencyStop}|${ops.paused.publishing}|${ops.paused.paidGeneration}`;
      if (lastOpsState !== null && lastOpsState !== opsKey) {
        if (!ops.emergencyStop && !ops.paused.publishing) resumePaused(db, ['publish.post', 'community.send_reply']);
        if (!ops.paused.paidGeneration) resumePaused(db, ['content.script', 'content.render', 'content.qc', 'imagepost.make']);
      }
      lastOpsState = opsKey;
      if (ops.paused.scheduler) return;

      // A YouTube post whose check gave up is asked about again (a read only).
      const asked = askAgainAboutYouTube(db, now);
      if (asked) log.info(`YouTube: ${asked} post(s) asked about again`);

      const s = getSettings();
      const tz = s.publishing.timezone;
      const date = localDate(now, tz);
      const time = localTime(now, tz);
      const day = localWeekday(now, tz);

      if (time >= s.research.dailyTime) daily('research.run', `research:${date}`);
      if (time >= addMinutes(s.research.dailyTime, 20) && s.production.autoDraftDaysAhead > 0) daily('planning.autodraft', `autodraft:${date}`);
      if (time >= addMinutes(s.research.dailyTime, 30)) daily('research.youtube', `youtube:${date}`);
      if (time >= addMinutes(s.research.dailyTime, 40)) daily('research.revisit', `revisit:${date}`);
      // What is trending, four times a day; after a late start only the latest slot runs.
      const slot = trendSlot(time);
      if (slot) daily('research.trending', `trending:${date}:${slot}`);
      if (time >= addMinutes(s.research.dailyTime, 45) && isRecapWindow(date)) daily('research.recap', `recap:${date}`);
      if (day === 'Mon' && time >= addMinutes(s.research.dailyTime, 50)) daily('ideas.refill', `ideas:${date}`);
      // Image posts: a fresh draft after research, waiting for his review (never published by itself).
      if (s.imagePosts.autoDraftPerDay > 0 && time >= addMinutes(s.research.dailyTime, 55)) daily('imagepost.autodraft', `imagepost-auto:${date}`);
      if (time >= '06:00') daily('accounts.refresh', `accounts:${date}`);
      if (time >= s.backup.dailyTime) daily('ops.backup', `backup:${date}`);
      if (time >= addMinutes(s.backup.dailyTime, 15)) daily('ops.prune', `prune:${date}`);
      // Short of room: the same clean-up runs now too (it removes only what it removes every day), at most every 6 hours.
      if (shortOfRoom() && !db.get("SELECT 1 AS done FROM jobs WHERE type = 'ops.prune' AND created_at > ? LIMIT 1", new Date(now.getTime() - LOW_DISK_EVERY_MS).toISOString())) {
        enqueue(db, { type: 'ops.prune', idempotencyKey: `prune-low:${now.toISOString()}`, maxAttempts: 1 });
      }
      // Phase 7: riso scratch + stills housekeeping (once daily, runs only when riso is enabled).
      if (s.risoReels?.enabled) daily('riso.cleanup', `riso-cleanup:${date}`);
      if (s.export.weeklyBundle && day === s.export.weeklyBundleDay && time >= s.export.weeklyBundleTime) daily('export.weekly_bundle', `bundle:${date}`);
      if (time >= '08:00') daily('experiments.analyze', `experiments:${date}`);
      if (time >= '07:00') daily('analytics.tracked_refresh', `tracked:${date}`);
      if (time >= '20:00') daily('analytics.numbers_reminder', `numbers:${date}`);
      // "Aaj ka plan" (src/planning/brief.js): kept as a report each morning; Telegram sends it when he wants it.
      if (time >= '09:00') daily('brief.daily', `brief:${date}`);
      if (s.community.fetchComments) {
        if (time >= '09:00') daily('community.fetch', `comments:${date}:am`);
        if (time >= '18:00') daily('community.fetch', `comments:${date}:pm`);
      }
      // Comment → DM: enqueue once per pollMinutes slot when the switch is on and at least one
      // enabled rule exists. The key includes the slot so it runs at most once per slot.
      if (s.community.keywordDm?.enabled) {
        // The slot is counted on his clock (the same day and time as every other key here).
        const [hh, mm] = time.split(':').map(Number);
        const slot = Math.floor((hh * 60 + mm) / (s.community.keywordDm.pollMinutes ?? 5));
        const hasEnabledRule = db.get("SELECT id FROM keyword_dm_rules WHERE platform = 'instagram' AND enabled = 1 LIMIT 1");
        if (hasEnabledRule) enqueue(db, { type: 'community.keyword_dm', payload: {}, idempotencyKey: `keyword-dm:${date}:${slot}`, maxAttempts: 1 });
      }
      if (day === s.analytics.weeklyReportDay && time >= s.analytics.weeklyReportTime) daily('report.weekly', `weekly:${date}`);
      // The experiments that run themselves exist from the app's first minute (src/learning/experiments-live.js).
      if (!experimentsMade) {
        ensureLiveExperiments(db);
        experimentsMade = true;
      }
      // Readings that failed or never ran (the laptop asleep or offline at that hour) are asked for while they count.
      if (now.getTime() - lastCatchUp >= CATCH_UP_MS) {
        lastCatchUp = now.getTime();
        const late = catchUpSnapshots(db, s, now);
        if (late.length) log.info(`numbers: ${late.length} missed reading(s) asked for again`);
      }

      // Budget-paused generation resumes when a new local day starts.
      const yesterday = addDaysToDateStr(date, -1);
      if (time >= '00:05' && !db.get('SELECT id FROM jobs WHERE idempotency_key = ?', `budget-resume:${date}`)) {
        const n = resumePaused(db, ['content.script', 'content.render', 'imagepost.make']);
        enqueue(db, { type: 'noop', payload: { resumed: n, after: yesterday }, idempotencyKey: `budget-resume:${date}` });
      }
    } catch (err) {
      log.error('scheduler tick failed', { error: err.message });
    }
  }

  return {
    start() {
      tick();
      timer = setInterval(tick, TICK_MS);
      log.info('scheduler started', { tickSeconds: TICK_MS / 1000 });
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    tick,
  };
}
