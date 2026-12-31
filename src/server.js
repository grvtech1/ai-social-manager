// Entry point: one local process = dashboard (127.0.0.1) + durable worker + scheduler.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { HOST, PORT, SHARE_PORT, assertLoopbackHost, ensureDataDirs, paths } from './config.js';
import { createLogger } from './core/logger.js';
import { answerFirst } from './core/priority.js';
import { createFreezeLog } from './ops/freeze-log.js';
import { openDatabase } from './db/database.js';
import { getOps, getSettings } from './core/settings.js';
import { createSecretStore } from './core/secrets.js';
import { createWorkerWithPublishLane } from './jobs/publish-lane.js';
import { createKeepAwake } from './core/keep-awake.js';
import { createHandlers } from './jobs/handlers.js';
import { createScheduler } from './jobs/scheduler.js';
import { enqueue, RECONCILE_MAX_ATTEMPTS, recoverExpiredLeases } from './jobs/queue.js';
import { seedSources } from './research/sources.js';
import { seedIdeaTopics } from './research/ideas.js';
import { markStaleResearchRuns } from './research/collector.js';
import { markInterruptedRenders } from './ops/prune.js';
import { seedMetricDefinitions } from './analytics/metrics.js';
import { applyRestoreAtBoot } from './ops/backup.js';
import { recordRestore } from './ops/after-restore.js';
import { createShareListener } from './publishing/share-listener.js';
import { createQuickTunnel } from './publishing/quick-tunnel.js';
import { revokeAllShares } from './publishing/shares.js';
import { recoverDrafts } from './content/edit-drafts.js';
import { healScriptReasons } from './content/script-failure.js';
import { createGuard, createRouter, fail, readBody, REQUEST_TIME_MS, send, serveFile, SECURITY_HEADERS } from './web/http.js';
import { newSessionKey, safeEqual, sessionCookie } from './web/session.js';
import { SHELLS, pickShell, parseUi, readUiCookie, sameFileAs, switchAllowed, switchTarget, uiCookie, uiSettingFrom } from './web/ui-switch.js'; // R4-V2 F1
import { KEEP_FOR_GOOD, assetPath, keptShell } from './web/asset-map.js';
import { clearTakeLeftovers } from './media/take-check.js';
import { clearBrowserLeftovers } from './media/cdp.js';
import { registerCore } from './web/api-core.js';
import { registerContent } from './web/api-content.js';
import { registerGrowth } from './web/api-growth.js';
import { registerCatchUp } from './web/api-catch-up.js';
import { registerAutomation } from './web/api-automation.js';
import { registerIdeas } from './web/api-ideas.js';
import { registerPresenter } from './web/api-presenter.js';
import { registerPhone } from './web/api-phone.js';
import { registerCovers } from './web/api-covers.js';
import { registerImagePosts } from './web/api-imageposts.js';
import { registerStoryboard } from './web/api-storyboard.js';
import { registerLearning } from './web/api-learning.js';
import { registerTakes } from './web/api-takes.js';
import { registerAiClips } from './web/api-aiclips.js';
import { registerHooks } from './web/api-hooks.js';
import { registerLineEdit } from './web/api-line-edit.js';
import { registerLooks } from './web/api-looks.js';
import { registerAiPicks } from './web/api-ai-picks.js';
import { registerLooksMake } from './web/api-looks-make.js';
import { registerShotsMake } from './web/api-shots-make.js';
import { registerColdOpen } from './web/api-cold-open.js';
import { registerHow } from './web/api-how.js';
import { registerWaveform } from './web/api-waveform.js';
import { registerScreenRecord } from './web/api-screen-record.js';
import { registerFiles } from './web/api-files.js';
import { registerOverWords } from './web/api-over-words.js';
import { registerScreen } from './web/api-screen.js';
import { registerAiHealth } from './web/api-ai-health.js';
import { registerPreflight } from './web/api-preflight.js';
import { registerAiCompare } from './web/api-ai-compare.js';
import { registerVoiceRef } from './web/api-voice-ref.js';
import { registerFullAi } from './web/api-full-ai.js';
import { registerVoiceWords } from './web/api-voice-words.js';
import { registerEditor } from './web/api-editor.js';
import { registerEditorResources } from './web/api-editor-resources.js';
import { registerEditorWindow } from './web/api-editor-window.js';
import { registerEditorPlan } from './web/api-editor-plan.js';
import { registerSeen } from './web/api-seen.js';
import { registerFilms } from './web/api-films.js';
import { registerSaidFacts } from './web/api-said-facts.js';
import { registerVideoNotes } from './web/api-video-notes.js';
import { registerEditorPropose } from './web/api-editor-propose.js';
import { registerEditorPacing } from './web/api-editor-pacing.js';
import { registerVeo } from './web/api-veo.js';
import { createVeoRuntime } from './cloud/veo/runtime.js';
import { registerVoiceCandidates } from './web/api-voice-candidates.js';
import { registerShotProject } from './web/api-shot-project.js';
import { registerEditorMotion } from './web/api-editor-motion.js';
import { registerEditorDelivery } from './web/api-editor-delivery.js';
import { registerRecordings } from './web/api-recordings.js';
import { registerEditorAiPass } from './web/api-editor-ai-pass.js';
import { registerFbVersion } from './web/api-fb-version.js';
import { registerFacebookSwitch } from './web/api-fb-switch.js';
import { registerMoves } from './web/api-moves.js';
import { registerFootageFx } from './web/api-footage-fx.js';
import { registerEffectLooks } from './web/api-effect-looks.js';
import { registerFxOutline } from './web/api-fx-outline.js';
import { registerEditorEffects } from './web/api-editor-effects.js';
import { registerEditorLoose } from './web/api-editor-loose.js';
import { registerWordFixes } from './web/api-word-fixes.js';
import { registerEditorFirst } from './web/api-editor-first.js';
import { registerAnimatedRender } from './web/api-animated.js';
import { registerEngineReels } from './web/api-engine-reels.js'; // R3-PORT
import { registerRiso } from './web/api-riso.js'; // Phase 1: AI-andar-se series
import { removeHalfUploads } from './web/upload-part.js';
import { sweepSnapshotsAtStartup } from './jobs/engine-reels.js'; // R3-PORT
import { createPhoneAccess, createPhoneHost, createServeControl, phoneCookie } from './web/phone.js';
import { createTelegramService } from './notify/telegram.js';
import { randomToken, nowIso } from './core/util.js';

const SERVABLE_DATA_DIRS = new Set(['media', 'exports', 'uploads']);

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  answerFirst();
  assertLoopbackHost();
  ensureDataDirs();
  const log = createLogger({ dir: paths.logs, level: process.env.ASM_LOG_LEVEL ?? 'info' });

  if (fs.existsSync(paths.pidFile)) {
    const pid = Number(fs.readFileSync(paths.pidFile, 'utf8'));
    if (pid && pid !== process.pid && pidAlive(pid)) {
      log.error(`Another instance is already running (pid ${pid}). Open http://${HOST}:${PORT} or run scripts\\stop.ps1 first.`);
      process.exit(2);
    }
  }
  const restored = await applyRestoreAtBoot(log); // installed locked down (after-restore.js)
  const freeze = createFreezeLog({ dir: paths.logs }); // W1.1: measures slow SQL / requests / loop stalls for 7 days (src/ops/freeze-log.js)
  const db = openDatabase(paths.db, freeze.probe);
  const freezeStart = freeze.start(db);
  if (freezeStart.error) log.warn('freeze log is off: its settings row could not be read', { error: freezeStart.error });
  recordRestore(db, restored, log);
  const settingsNow = () => getSettings(db);
  // No account configuration/token callback is supplied until an authorized setup is implemented.
  const veoRuntime = createVeoRuntime({db,getSettings:settingsNow});
  const secrets = createSecretStore({ dir: paths.secrets, log });

  seedSources(db, (m) => log.warn(m));
  seedIdeaTopics(db, settingsNow());
  seedMetricDefinitions(db);

  // Mark any research run that was left in 'running' state for more than 2 hours as failed.
  // Covers crashes or forced stops that happened between the INSERT and the final UPDATE.
  const staleRuns = markStaleResearchRuns(db);
  if (staleRuns > 0) log.warn(`marked ${staleRuns} stale research run(s) as failed at startup`);
  // A render still marked as running was interrupted (no render runs before the worker starts): failed, so its
  // working files can be cleared and its folder pruned like any other.
  const staleRenders = markInterruptedRenders(db);
  if (staleRenders > 0) log.warn(`marked ${staleRenders} interrupted render(s) as failed at startup`);

  const halfUploads = removeHalfUploads(db);
  if (halfUploads > 0) log.warn(`removed ${halfUploads} half upload(s) at startup: the app stopped before they were complete`);

  // R3-PORT: temporary copies of reels that the 3D reel engine's jobs and estimates left in its scratch folder (the app stopped mid-render).
  const leftCopies = sweepSnapshotsAtStartup({ settings: settingsNow() });
  if (leftCopies > 0) log.warn(`removed ${leftCopies} old temporary reel cop${leftCopies === 1 ? 'y' : 'ies'} of the 3D reel engine at startup`);

  // Recover anything interrupted by a crash, shutdown or sleep before taking new work.
  const recovered = recoverExpiredLeases(db, new Date(Date.now() + 10 * 60_000));
  await veoRuntime.recover({queueJobs:recovered.needsReconciliation,poll:false});
  for (const job of recovered.needsReconciliation) {
    if (job.type === 'publish.post') {
      db.run("UPDATE posts SET state = 'needs_reconciliation', last_error = 'Interrupted mid-publish (app stopped)', updated_at = ? WHERE id = ? AND state = 'uploading'", nowIso(), job.payload.postId);
      enqueue(db, { type: 'publish.reconcile', payload: { postId: job.payload.postId }, maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `reconcile:${job.id}` });
    }
  }
  if (recovered.requeued || recovered.stopped || recovered.needsReconciliation.length) log.warn('recovered interrupted jobs at start-up', { requeued: recovered.requeued, stopped: recovered.stopped, reconciling: recovered.needsReconciliation.length });
  const told = healScriptReasons(db); // scripts that gave up before the reason was written on the video
  if (told) log.info(`wrote why on ${told} video(s) whose script was not written`);

  // Slice 6 (M2): scan for editor drafts that had unsaved changes when the server last stopped.
  // Drafts are durable in SQLite; this scan surfaces them so the UI can show a recovery banner.
  const staleDrafts = recoverDrafts(db);
  if (staleDrafts.length) log.warn(`${staleDrafts.length} editor draft(s) with unsaved changes found at startup`, { contentIds: staleDrafts.map((d) => d.contentId) });

  // No publish step runs before the worker starts: a share link a stopped step left valid ends now.
  const staleShares = revokeAllShares(db);
  if (staleShares) log.warn(`ended ${staleShares} share link(s) left open by an interrupted publish step`);

  // The share port's listener and the temporary public link Instagram fetches carousel pictures and chosen covers
  // through (opened per publish step, pointed only at that port once this app holds it). A link a crash left open is
  // stopped now.
  let quickTunnel = null;
  const shareListener = createShareListener({ db, port: SHARE_PORT, host: HOST, mediaDir: paths.media, log, keepOpen: () => Boolean(quickTunnel?.active()) });
  quickTunnel = createQuickTunnel({
    port: SHARE_PORT, host: HOST, listener: shareListener, log: log.child('tunnel'),
    halted: () => { const ops = getOps(db); return ops.emergencyStop || ops.paused.publishing; },
  });
  quickTunnel.cleanupStale();
  const handlers = createHandlers({ db, secrets, getSettings: settingsNow, quickTunnel,veoRuntime });
  const worker = createWorkerWithPublishLane({ db, handlers, log: log.child('worker'), keepAwake: createKeepAwake({ log: log.child('awake') }) });
  const scheduler = createScheduler({ db, getSettings: settingsNow, log: log.child('scheduler'), liveJobs: () => worker.liveJobIds(),onRecovered:(jobs)=>veoRuntime.recover({queueJobs:jobs,poll:false}) });
  const telegram = createTelegramService({ db, secrets, getSettings: settingsNow, log: log.child('telegram'), workerStatus: () => worker.status(),
    phoneUrl: () => (phoneAccess.isEnabled() && phoneHost.host() ? `https://${phoneHost.host()}` : null) });

  const csrfToken = randomToken(32);
  const indexHtml = fs.readFileSync(path.join(paths.public, 'index.html'), 'utf8').replace('__CSRF_TOKEN__', csrfToken);
  // R4-V2 F1: the second interface's shell, read once with the same token. No file, or one that cannot be read = it is not
  // offered (the first one always is, and the app still starts). Its file is never served as a plain static file (isExtraShell).
  // App v5 P1A: the third interface (public/v5/index.html) is read and guarded the same way.
  const extraShells = [2, 3].map((ui) => {
    const file = path.join(paths.public, SHELLS[ui]);
    let html = null;
    try {
      if (fs.existsSync(file)) html = fs.readFileSync(file, 'utf8').replace('__CSRF_TOKEN__', csrfToken);
    } catch (err) {
      log.warn(`interface ${ui}'s shell could not be read; it is not offered`, { error: err.message });
    }
    return Object.freeze({ ui, html, isShell: sameFileAs(file) });
  });
  const shellHtml = (ui) => (ui === 1 ? indexHtml : extraShells.find((s) => s.ui === ui)?.html ?? null);
  // The v5 shell is served with its files named /b/<hash>/..., so the browser keeps them (web/asset-map.js). Filled once, five
  // seconds after the start or at an earlier ask: it is about half a second of disk work, and the health answer of a start
  // must not wait for it.
  // ASM_PLAIN_ASSETS=1: plain paths, as before (the way back, and for someone who changes files while the app runs).
  let filled = null;
  const v5Shell = () => {
    const html = shellHtml(3);
    filled ??= html && process.env.ASM_PLAIN_ASSETS !== '1' ? keptShell(html, paths.public, log) : { html, hash: null };
    return filled;
  };
  /** Is this interface offered? 1 always; 2 and 3 only while their shell file could be read. */
  const offered = (ui) => ui !== null && shellHtml(ui) !== null;
  const isExtraShell = (file) => extraShells.some((s) => s.isShell(file));
  const router = createRouter();
  // Phone access (src/web/phone.js): the phone's Tailscale HTTPS name, paired phones.
  const phoneHost = createPhoneHost();
  const phoneAccess = createPhoneAccess({ dataDir: paths.data });
  const serveControl = createServeControl({ port: PORT, access: phoneAccess, log: log.child('phone') });
  let server;
  let shuttingDown = false;
  const ctx = {
    db, secrets, getSettings: settingsNow, log, worker, scheduler, telegram, port: PORT, phoneHost, phoneAccess, serveControl, shareListener, quickTunnel,veoRuntime,
    shutdown: async (why) => {
      if (shuttingDown) return;
      shuttingDown = true;
      log.info(`shutting down (${why})`);
      scheduler.stop();
      telegram.stop();
      quickTunnel.stopWaiting();
      await worker.stop(25_000);
      await serveControl.stop().catch(() => {});
      quickTunnel.stop();
      shareListener.close();
      server?.close();
      freeze.stop(); // before the database closes: no statement is timed on a closed handle
      db.close();
      try {
        fs.rmSync(paths.pidFile, { force: true });
      } catch {
        // already gone
      }
      process.exit(0);
    },
  };
  registerCore(router, ctx);
  registerContent(router, ctx);
  registerGrowth(router, ctx);
  registerCatchUp(router, ctx); // W0.4: offers to post a missed slot (his click only)
  registerAutomation(router, ctx);
  registerIdeas(router, ctx);
  registerPresenter(router, ctx);
  registerAnimatedRender(router, ctx);
  registerPhone(router, ctx);
  registerCovers(router, ctx);
  registerImagePosts(router, ctx);
  registerStoryboard(router, ctx);
  registerTakes(router, ctx);
  registerAiClips(router, ctx);
  registerLearning(router, ctx);
  registerHooks(router, ctx);
  registerLineEdit(router, ctx); // UI3 step 4: the words of one script line, by hand
  registerLooks(router, ctx); // P1B: the look of each script line
  registerAiPicks(router, ctx); // P1B: what the AI changed, and Undo
  registerColdOpen(router, ctx);
  registerHow(router, ctx);
  registerWaveform(router, ctx);
  registerScreenRecord(router, ctx);
  registerFiles(router, ctx);
  registerFilms(router, ctx);
  registerScreen(router, ctx);
  registerAiHealth(router, ctx);
  const preflightChecks = registerPreflight(router, ctx);
  const looksMake = registerLooksMake(router, ctx, { checks: preflightChecks }); // P1D: the Make screen's read, Mix and One look (shares the 60 s PC checks)
  registerShotsMake(router, ctx, looksMake); // P1D D3: make one shot again, and its picture (same checks and reads)
  registerAiCompare(router, ctx);
  registerVoiceRef(router, ctx);
  registerFullAi(router, ctx);
  registerVoiceWords(router, ctx); // W0.3: the words a ZONOS voice could not spell, and his spelling
  registerEditor(router, ctx);
  registerEditorResources(router, ctx);
  registerOverWords(router, ctx); // his own clip or picture over his words
  registerEditorWindow(router, ctx); // Editor 2c: "Preview this section" of a recording from takes
  registerEditorPlan(router, ctx); // where every word of his edit stands in the video, and how long it gets
  registerSeen(router, ctx); // "Have I shown this before?" on Check
  registerSaidFacts(router, ctx); // .../said-facts: his dates and numbers on the page he read
  registerVideoNotes(router, ctx); // .../notes: "at 0:23 change this" on a finished video, for the maker
  registerEditorPropose(router, ctx); // R5: suggested edits (behind settings.aiEdit.proposals)
  registerEditorPacing(router, ctx); // P10 E2: pacing hints (behind settings.aiEdit.pacingHints)
  registerVeo(router, ctx);
  registerVoiceCandidates(router,ctx);
  registerShotProject(router,ctx);
  registerEditorMotion(router,ctx);
  registerEditorDelivery(router,ctx);
  registerRecordings(router, ctx); // P1C: recording-first videos
  registerEditorAiPass(router, ctx); // P1C: the AI first pass and "Undo AI edit"
  registerFbVersion(router, ctx);
  registerFacebookSwitch(router, ctx); // W0.5: Post to Facebook on/off
  registerMoves(router, ctx); // Slice 8: /moves/* static + /api/content/:id/moves routes
  registerFootageFx(router); // /fx/*: the footage-effects engine for the Edit screen's live picture
  registerEffectLooks(router, ctx); // /api/effect-looks: effect settings he saved under a name
  registerFxOutline(router, ctx); // POST /api/fx-outline: his outline in one picture, for "Play it"
  registerEditorEffects(router, ctx); // .../editor/effects: what "Suggest places" asks for, and his No thanks
  registerEditorFirst(router, ctx); // .../editor/first: how the first edit's questions were listened to
  registerEditorLoose(router, ctx); // .../editor/loose-ends: his "Fine as it is" under a sentence
  registerWordFixes(router, ctx); // /api/word-fixes: the words he corrected
  registerEngineReels(router, ctx); // R3-PORT
  registerRiso(router, ctx); // Phase 1: AI-andar-se series
  const sessionKey = newSessionKey(paths.data);
  // A test-take check cut short by a stop leaves its files in data/tmp.
  try {
    clearTakeLeftovers();
  } catch (err) {
    log.warn('could not clear old test-take files', { error: err.message });
  }
  // A page capture cut short by a stop leaves its browser profile in data/tmp (the browser itself
  // exits with the app: it runs on a pipe the app holds).
  const browserLeftovers = clearBrowserLeftovers();
  if (browserLeftovers) log.info(`removed ${browserLeftovers} browser profile(s) left by an interrupted page capture`);
  const guard = createGuard({ port: PORT, csrfToken, sessionKey, phone: { host: phoneHost.host, check: phoneAccess.check } });
  // Tailscale may start after the app (or be set up later): look for the phone name once the app
  // listens and every few minutes; the forwarding is switched on only while the app runs.
  const findPhoneHost = async () => {
    try {
      const { tailscale } = await phoneHost.refresh();
      if (tailscale.installed && tailscale.running && (phoneHost.host() || !phoneAccess.isEnabled())) await serveControl.sync();
    } catch (err) {
      log.warn('phone access: could not ask Tailscale', { error: err.message });
    }
  };
  const pairPage = (message = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pair this phone</title><link rel="stylesheet" href="/css/app.css"></head>`
    + `<body class="callback"><main class="card pair"><h1>Pair this phone</h1><p>On the laptop open <strong>Setup → Phone</strong>, press <strong>Pair a phone</strong> and type the 8-letter code here. It works once, for 10 minutes.</p>`
    + `${message ? `<p class="pair-error">${message}</p>` : ''}<form method="post" action="/pair"><input name="code" placeholder="ABCD-EFGH" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12" required autofocus>`
    + `<button class="btn primary" type="submit">Pair</button></form></main></body></html>`;
  const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/css/app.css"></head><body class="callback"><main class="card"><h1>${title}</h1><p>${body}</p></main></body></html>`;

  // R4-V2 F1: the ui.version setting (1, 2 or 3); if it cannot be read, the first interface is served.
  const uiSetting = () => uiSettingFrom(settingsNow, log);

  server = http.createServer({ requestTimeout: REQUEST_TIME_MS }, async (req, res) => {
    let url;
    const matched = freeze.watch(req, res);
    try {
      url = URL.parse(req.url, `http://${HOST}:${PORT}`);
      if (!url) return send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } }); // "//" is no address
      // /b/<hash>/v5|v2|js/... is the same file as the path without the start. It is cut off HERE, before the guard, the phone's
      // block list and the shell check, so no rule is passed by. Only GET; anything else under /b/ is not found.
      let asset = null;
      if (url.pathname.startsWith('/b/')) {
        asset = req.method === 'GET' ? assetPath(url.pathname) : null;
        if (!asset) return send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } });
        url.pathname = asset.pathname;
      }
      // Phone pairing (its HTTPS name only): the form, then the one-time code -> device key cookie.
      if (url.pathname === '/pair' && (req.method === 'GET' || req.method === 'POST')) {
        if (!guard(req, url.pathname).viaPhone) return send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } });
        // same-origin, not the app's no-referrer: with no-referrer a browser sends "Origin: null" on a
        // form POST (Fetch spec), and the guard needs the phone address there.
        const html = { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin' };
        if (req.method === 'GET') return send(res, 200, pairPage(), html);
        const code = new URLSearchParams((await readBody(req, 2000)).toString('utf8')).get('code');
        const r = phoneAccess.redeem(code, { userAgent: req.headers['user-agent'], tsUser: req.headers['tailscale-user-login'] });
        if (r.error) return send(res, 403, pairPage(r.error === 'too_many' ? 'Five phones are already paired. Remove one on the laptop (Setup → Phone), then make a new code.' : 'That code is wrong or has expired. Make a new code on the laptop (Setup → Phone).'), html);
        log.info('a phone was paired', { device: r.device.name });
        res.writeHead(303, { ...SECURITY_HEADERS, 'Set-Cookie': phoneCookie(r.token), Location: '/', 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (url.pathname === '/launch' && req.method === 'GET') {
        const launchAccess = guard(req, url.pathname);
        if (!safeEqual(url.searchParams.get('k'), sessionKey)) return send(res, 403, page('Invalid launch link', 'Start the app with scripts\\start.ps1 to open the dashboard.'), { 'Content-Type': 'text/html; charset=utf-8' });
        // The desktop shortcut says which interface it wants (&ui=1|2|3), so it opens the same one every time, with or without a ui cookie in
        // this browser. Only after the key was checked, only one that is offered, and never from a link on another site.
        const cookies = [sessionCookie(sessionKey)];
        const wanted = parseUi(url.searchParams.get('ui'));
        if (switchAllowed(req) && offered(wanted)) cookies.push(uiCookie(wanted, { secure: Boolean(launchAccess?.viaPhone) }));
        res.writeHead(302, { ...SECURITY_HEADERS, 'Set-Cookie': cookies, Location: '/', 'Cache-Control': 'no-store' });
        return res.end();
      }
      let access = null;
      try {
        access = guard(req, url.pathname);
      } catch (err) {
        if (err.code === 'phone_unpaired' && req.method === 'GET' && !url.pathname.startsWith('/api/')) {
          res.writeHead(302, { ...SECURITY_HEADERS, Location: '/pair', 'Cache-Control': 'no-store' });
          return res.end();
        }
        if (err.code === 'unauthenticated' && req.method === 'GET' && !url.pathname.startsWith('/api/')) {
          return send(res, 401, page('Sign-in needed', 'The app was started again, or this browser never opened it. Open the app once from its icon on your desktop. Then this page opens by itself.<script src="/js/sign-in-wait.js"></script>'), { 'Content-Type': 'text/html; charset=utf-8' });
        }
        throw err;
      }
      // A handler that refuses the phone for one kind of job (the path alone cannot tell) reads this.
      req.viaPhone = Boolean(access?.viaPhone);
      // R4-V2 F1: /?ui=1|2|3 picks the interface for this browser. Only here, after the guard: a request that is not signed in
      // (or an unpaired phone) never gets this far, so it never receives the cookie. The answer is always 303 to "/" or to one of
      // a few fixed pages of look 2 (switchTarget: nothing else of the request is in it); any other value is ignored, and 2 is
      // ignored while there is no second shell.
      // A request that came from a link on another site (Sec-Fetch-Site) is ignored too: the normal shell is served.
      if (req.method === 'GET' && url.pathname === '/' && url.searchParams.has('ui') && switchAllowed(req)) {
        const choice = parseUi(url.searchParams.get('ui'));
        if (offered(choice)) {
          log.info(`ui switched to ${choice}`);
          res.writeHead(303, { ...SECURITY_HEADERS, 'Set-Cookie': uiCookie(choice, { secure: req.viaPhone }), Location: switchTarget(choice, url.searchParams), 'Cache-Control': 'no-store' });
          return res.end();
        }
      }
      if (url.pathname.startsWith('/files/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const rel = decodeURIComponent(url.pathname.slice('/files/'.length));
        const top = rel.split('/')[0];
        if (!SERVABLE_DATA_DIRS.has(top) || rel.includes('..')) return send(res, 404, { ok: false, error: { code: 'not_found', message: 'Not found' } });
        return serveFile(req, res, path.join(paths.data, rel), path.join(paths.data, top));
      }
      const route = router.match(req.method, url.pathname);
      if (route) {
        matched(route.pattern);
        return await route.handler(req, res, route.params, url);
      }
      if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
        if (url.pathname === '/' || url.pathname === '/index.html') {
          // R4-V2 F1: the cookie, else the setting (read only then), else the first shell. No second shell: the first, nothing read.
          // A chosen interface whose shell is not there (2 or 3 without its file) falls back to the first.
          const ui = pickShell({ cookie: readUiCookie(req), setting: uiSetting });
          const html = (ui === 3 ? v5Shell().html : shellHtml(ui)) ?? indexHtml;
          return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
        }
        // R4-V2 F1: the second shell is served only through "/" (the raw file holds the token placeholder). Decided by the
        // real path of the file asked for, so no spelling of its name (case, //, 8.3 name, ::$DATA ...) gets it as a static file.
        if (isExtraShell(path.join(paths.public, url.pathname))) return send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } });
        // Kept for good only under today's hash, and only while the file is as it was when the hash was made. An old hash (a tab
        // left open during an update) gets today's file, asked for again each time.
        const file = path.join(paths.public, url.pathname);
        const shell = asset ? v5Shell() : null;
        const cache = shell && asset.hash === shell.hash && shell.unchanged(file) ? KEEP_FOR_GOOD : undefined;
        return serveFile(req, res, file, paths.public, { compress: true, log, cache });
      }
      send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } });
    } catch (err) {
      if (!(err?.status) || err.status >= 500) log.error('request failed', { path: url?.pathname, error: err?.message, stack: String(err?.stack ?? '').slice(0, 800) });
      if (!res.headersSent) fail(res, err);
      else res.end();
    }
  });

  server.on('error', (err) => {
    log.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the other program or set ASM_PORT.` : `server error: ${err.message}`);
    process.exit(1);
  });

  // Temporary Instagram media links (public_url mode only): see src/publishing/share-listener.js.
  shareListener.sync();
  // A tunnel named (or removed) in data/local-tools.json is noticed within a minute.
  setInterval(() => shareListener.sync(), 60_000).unref();
  server.listen(PORT, HOST, () => {
    fs.writeFileSync(paths.pidFile, String(process.pid));
    log.info(`AI Social Manager running at http://${HOST}:${PORT} (data: ${paths.data})`);
    // ASM_NO_WORKER=1 (tools that only look at the screens, scripts/smoke/screens.mjs): no job, schedule or bot runs.
    if (process.env.ASM_NO_WORKER === '1') {
      log.info('worker, scheduler and Telegram bot off (ASM_NO_WORKER)');
    } else {
      worker.start();
      scheduler.start();
      telegram.start();
    }
    findPhoneHost();
    setInterval(findPhoneHost, 3 * 60_000).unref();
    // In a quiet moment, so that the first open of the new screens need not wait for it. An open before that makes it itself.
    setTimeout(v5Shell, 5000).unref();
  });
  // A stopped or crashed app never leaves the phone address forwarded to a free port, nor a temporary link open.
  process.on('exit', () => {
    serveControl.stopSync();
    quickTunnel.stop();
  });

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => ctx.shutdown(sig));
  process.on('unhandledRejection', (err) => log.error('unhandled rejection', { error: String(err?.message ?? err) }));
  // A crash is written to the app's own log first (data/logs/app-*.jsonl), then the process ends.
  process.on('uncaughtException', (err) => {
    log.error('crashed: uncaught exception', { error: String(err?.message ?? err), stack: String(err?.stack ?? '').slice(0, 2000) });
    process.exit(1);
  });
}

main().catch((err) => {
  process.stderr.write(`Fatal start-up error: ${err.stack ?? err}\n`);
  process.exit(1);
});

export { SECURITY_HEADERS };
