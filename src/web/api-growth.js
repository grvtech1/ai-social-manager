// Accounts (OAuth), publishing, analytics, experiments, reports, learning, community.
import path from 'node:path';
import { readJson, ok, send, mediaUrl } from './http.js';
import { paths } from '../config.js';
import { consumeOAuthState, createOAuthState, getAccount, pkcePair } from '../publishing/oauth.js';
import { youtubeAuthUrl, youtubeDisconnect, youtubeExchangeCode, requestedScopes } from '../publishing/youtube.js';
import { instagramAuthUrl, instagramConnectWithToken, instagramDisconnect, instagramExchangeCode, instagramScopes } from '../publishing/instagram.js';
import { directMissing } from '../publishing/instagram-direct.js';
import { facebookConnectWithToken, facebookDisconnect, facebookScopes } from '../publishing/facebook.js';
import { applyPostCover, cancelPost, recordManualPost, resetTrialReelIneligible, retryPost, schedulePublishing } from '../publishing/publisher.js';
import { listPosts } from './posts-list.js';
import { enqueue, RECONCILE_MAX_ATTEMPTS } from '../jobs/queue.js';
import { analyzeExperiment, createExperiment, currentResult, dashboardSummary, dataMark, shownRecommendations, shownReport, upsertLearning, weeklyReport } from '../analytics/learning.js';
import { importMetricsCsv, retentionCurve } from '../analytics/collect.js';
import { currentLearning, shownLog } from '../analytics/learning-loop.js';
import { keepQuestion, ownAnswers, refreshOwn } from '../analytics/own-answers.js';
import { retentionReport } from '../learning/retention-report.js';
import { numbersDue, recordNumbers, verifyYoutubePost } from '../analytics/manual-numbers.js';
import { addTrackedLink, listTrackedLinks, recordTrackedNumbers, removeTrackedLink, trackedRefreshSources } from '../analytics/tracked-links.js';
import { linkMyVideo, listMyVideos, MY_VIDEOS_FOLDER } from '../analytics/my-videos.js';
import { whyViews } from '../analytics/why-views.js';
import { comparisonPosts, postComparison, saveComparisonNumbers } from '../analytics/post-comparison.js';
import { ensureLiveExperiments, liveSpec, liveSummary, ruleOf, suggestFromResult, VARIANT_LABELS } from '../learning/experiments-live.js';
import { ruleDef } from '../learning/registry.js';
import { dailyBrief } from '../planning/brief.js';
import { createYoutubePublic } from '../research/youtube-public.js';
import { getItem } from '../content/store.js';
import { countWaiting, createCorrection, draftReply, importComments, listComments, queueReplySend, topicFromComment, updateComment } from '../community/comments.js';
import { isRuleTarget, keywordDmList, keywordDmView, normalizeKeywords, runKeywordDms, saveDmOffer, saveKeywordRule } from '../community/keyword-dm.js';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { parseJson, zonedTimeToUtc } from '../core/util.js';

function callbackPage(title, message, okFlag, port) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><link rel="stylesheet" href="/css/app.css"></head><body class="callback"><main class="card"><h1>${okFlag ? '✓' : '✗'} ${esc(title)}</h1><p>${esc(message)}</p><p><a class="btn" href="http://127.0.0.1:${port}/#/publishing">Back to the app</a></p></main></body></html>`;
}

export function registerGrowth(router, ctx) {
  const { db, secrets, getSettings, port } = ctx;
  const redirect = (platform) => `http://${platform === 'instagram' ? 'localhost' : '127.0.0.1'}:${port}/oauth/${platform}/callback`;

  // ---- accounts ----
  router.get('/api/accounts', (req, res) => {
    const s = getSettings();
    ok(res, {
      youtube: { ...getAccount(db, 'youtube'), redirectUri: redirect('youtube'), requestedScopes: requestedScopes(s), clientConfigured: secrets.has('google_client_id') && secrets.has('google_client_secret') },
      instagram: {
        ...getAccount(db, 'instagram'), redirectUri: redirect('instagram'), requestedScopes: instagramScopes(s), appConfigured: secrets.has('meta_app_id') && secrets.has('meta_app_secret'),
        // signInPossible: Meta's Instagram API only accepts https redirect URIs. When the redirect is http
        // (always, unless a future config adds an https base URL) the OAuth button leads to "Invalid redirect_uri".
        // The UI reads this flag to promote the paste-token route and explain why sign-in cannot work here.
        signInPossible: redirect('instagram').startsWith('https:'),
        // Image posts: Instagram fetches the pictures through the temporary link (cloudflared on this PC).
        tunnelHelper: Boolean(ctx.quickTunnel?.available()),
      },
      // A Facebook Page: connected by pasting a token (no redirect), so no redirect URI is shown.
      facebook: { ...getAccount(db, 'facebook'), requestedScopes: facebookScopes(s), appConfigured: secrets.has('facebook_app_id') && secrets.has('facebook_app_secret'),
        // reelsWay: 'direct' when Instagram Reels go straight to Meta through this Page, else what is missing (instagram-direct.js).
        reelsWay: getAccount(db, 'instagram').status === 'connected' ? directMissing(db, s) ?? 'direct' : null },
      mode: s.publishing.mode,
    });
  });
  router.post('/api/accounts/:platform/connect', async (req, res, { platform }) => {
    const s = getSettings();
    if (platform === 'youtube') {
      const { verifier, challenge } = pkcePair();
      const state = createOAuthState(db, { platform, redirectUri: redirect(platform), verifier });
      ok(res, { authUrl: await youtubeAuthUrl({ secrets, settings: s, redirectUri: redirect(platform), state, challenge }) });
    } else if (platform === 'instagram') {
      const state = createOAuthState(db, { platform, redirectUri: redirect(platform) });
      ok(res, { authUrl: await instagramAuthUrl({ secrets, settings: s, redirectUri: redirect(platform), state }) });
    } else throw invalid('Unknown platform');
  });
  router.post('/api/accounts/instagram/token', async (req, res) => ok(res, await instagramConnectWithToken({ db, secrets, settings: getSettings(), token: (await readJson(req, 10_000)).token })));
  // Facebook Page: a pasted user token (or a never-expiring Page token). With several Pages the answer is a 409
  // "choose_page" listing them (names only); the same token comes back with the chosen pageId.
  router.post('/api/accounts/facebook/token', async (req, res) => {
    const b = await readJson(req, 10_000);
    const pageId = b.pageId == null || b.pageId === '' ? null : String(b.pageId);
    if (pageId && !/^\d{1,30}$/.test(pageId)) throw invalid('pageId must be a Facebook Page id');
    const account = await facebookConnectWithToken({ db, secrets, settings: getSettings(), token: b.token, pageId });
    db.audit('owner', 'account.connect', 'facebook', { account: account.account_name });
    ok(res, account);
  });
  router.post('/api/accounts/instagram/reset-trial-ineligible', (req, res) => {
    resetTrialReelIneligible(db);
    db.audit('owner', 'account.reset_trial_ineligible', 'instagram', {});
    ok(res, { ok: true });
  });
  router.post('/api/accounts/:platform/disconnect', async (req, res, { platform }) => {
    if (platform === 'youtube') ok(res, await youtubeDisconnect({ db, secrets }));
    else if (platform === 'instagram') ok(res, await instagramDisconnect({ db, secrets }));
    else if (platform === 'facebook') ok(res, facebookDisconnect({ db, secrets }));
    else throw invalid('Unknown platform');
  });
  // Only fixed text is shown: query parameters are attacker-controllable and never echoed.
  const OAUTH_ERRORS = { access_denied: 'You cancelled or denied access.', invalid_request: 'The provider rejected the request.', invalid_scope: 'A requested permission is not enabled for this app.', server_error: 'The provider had an error. Try again.', temporarily_unavailable: 'The provider is temporarily unavailable. Try again.' };
  router.get('/oauth/:platform/callback', async (req, res, { platform }, url) => {
    try {
      if (!['youtube', 'instagram'].includes(platform)) throw new Error('Unknown platform');
      const error = url.searchParams.get('error');
      if (error) throw new Error(OAUTH_ERRORS[error] ?? 'The provider returned an error.');
      const row = consumeOAuthState(db, url.searchParams.get('state'), platform);
      const code = url.searchParams.get('code');
      if (!code) throw new Error('No authorisation code returned');
      const account = platform === 'youtube'
        ? await youtubeExchangeCode({ db, secrets, code, verifier: row.verifier, redirectUri: row.redirect_uri })
        : await instagramExchangeCode({ db, secrets, settings: getSettings(), code, redirectUri: row.redirect_uri });
      db.audit('owner', 'account.connect', platform, { account: account.account_name });
      send(res, 200, callbackPage(`${platform === 'youtube' ? 'YouTube' : 'Instagram'} connected`, `Connected as ${account.account_name}. You can close this tab.`, true, port), { 'Content-Type': 'text/html; charset=utf-8' });
    } catch (err) {
      ctx.log.warn('oauth callback failed', { platform, error: err.message });
      send(res, 400, callbackPage('Connection failed', `${err.message}${err.hint ? ` — ${err.hint}` : ''}`, false, port), { 'Content-Type': 'text/html; charset=utf-8' });
    }
  });

  // ---- publishing ----
  // The upload record stays on this PC; each post says only whether his cover went on it, and shows the cover Apply
  // cover would send now as a picture link (never its path on this PC). ?covers=0 (the new pages) leaves that picture out: src/web/posts-list.js.
  router.get('/api/posts', (req, res, p, url) => ok(res, listPosts(db, { dataDir: paths.data, covers: url?.searchParams.get('covers') !== '0' })));
  router.post('/api/content/:id/publish', async (req, res, { id }) => {
    const b = await readJson(req);
    const s = getSettings();
    let at = null;
    if (b.date && b.time) at = zonedTimeToUtc(b.date, b.time, s.publishing.timezone).toISOString();
    // An Instagram Trial Reel (non-followers first): MANUAL or SS_PERFORMANCE, checked by schedulePublishing.
    // youtubeRepeatOk: he was told that the title or the file is on YouTube already (youtubeRepeat.at: since when), and wants it there all the same.
    const options = { ...(b.instagramTrial ? { instagram: { trial: String(b.instagramTrial) } } : {}), ...(typeof b.youtubeRepeatOk === 'string' ? { youtube: { repeatOk: b.youtubeRepeatOk } } : {}) };
    ok(res, { postIds: schedulePublishing(db, s, id, { platforms: b.platforms ?? getItem(db, id).targetPlatforms, at, mode: 'publish', actor: req.viaPhone ? 'phone' : 'owner', options, expectedApprovalId: b.expectedApprovalId }) }, 201);
  });
  router.post('/api/content/:id/manual-post', async (req, res, { id }) => {
    const settings = getSettings();
    const post = recordManualPost(db, id, await readJson(req), settings);
    // Only status.privacyStatus + processed upload state can verify public visibility.
    // Reading a saved key can itself fail; verification must not undo a recorded manual post.
    let statusLookup = null;
    if (post.platform === 'youtube' && secrets?.has('youtube_api_key')) {
      statusLookup = async (videoId) => {
        const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
        return yt.videoStatus(videoId);
      };
    }
    const verification = post.platform === 'youtube' ? await verifyYoutubePost(post.remote_url, { statusLookup }) : { status: 'unknown' };
    const hint = {
      public: `Checked: public on YouTube${verification.title ? ` ("${verification.title}")` : ''}. Visibility is verified; confirm this is your intended upload.`,
      not_public: `YouTube reports ${verification.privacyStatus} visibility: check it in YouTube Studio.`,
      processing: 'YouTube reports public visibility, but the upload is still processing. Check YouTube Studio before calling it live.',
      reachable: 'The YouTube link is reachable; public visibility is not verified. Check visibility in YouTube Studio.',
      unavailable: 'YouTube could not serve the embed. The video may be private, missing or embedding disabled; check the link and YouTube Studio.',
      unknown: 'YouTube visibility could not be verified. Check the link and YouTube Studio.',
    }[verification.status];
    if (hint) db.run('UPDATE posts SET recovery_hint = ? WHERE id = ?', hint, post.id);
    ok(res, { ...post, ...(hint ? { recovery_hint: hint } : {}), verification }, 201);
  });
  // Check-ins (24 h, 72 h, 7 days) still waiting for numbers, and the numbers you type in.
  router.get('/api/analytics/due', (req, res) => ok(res, numbersDue(db, getSettings())));
  router.post('/api/posts/:id/numbers', async (req, res, { id }) => ok(res, recordNumbers(db, id, await readJson(req)), 201));
  router.post('/api/posts/:id/retry', async (req, res, { id }) => {
    const repeatOk = (await readJson(req, 1_000))?.youtubeRepeatOk === true; // "Send it as a new video"
    const { upload_session_json: _, ...post } = retryPost(db, id, { settings: getSettings(), actor: req.viaPhone ? 'phone' : 'owner', repeatOk }); // never shown: it can hold an upload address (store.js contentDetail)
    ok(res, post);
  });
  router.post('/api/posts/:id/cancel', async (req, res, { id }) => {
    // notOnAccount: his confirmed "it is not on my account" for a post waiting for his check (see cancelPost).
    const body = await readJson(req, 10_000);
    ok(res, cancelPost(db, id, { notOnAccount: body?.notOnAccount === true, actor: req.viaPhone ? 'phone' : 'owner' }));
  });
  router.post('/api/posts/:id/cover', async (req, res, { id }) => {
    const { cover } = await readJson(req, 10_000);
    ok(res, await applyPostCover({ db, secrets, settings: getSettings(), postId: id, expected: cover, actor: req.viaPhone ? 'phone' : 'owner' }));
  });
  router.post('/api/posts/:id/reconcile', async (req, res, { id }) => {
    if (!db.get('SELECT id FROM posts WHERE id = ?', id)) throw notFound('Post');
    const lookOnly = (await readJson(req, 1_000))?.lookOnly === true; // his "Check the platform" button: look, never publish
    ok(res, enqueue(db, { type: 'publish.reconcile', payload: { postId: id, ...(lookOnly ? { lookOnly: true } : {}) }, maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `reconcile:manual:${id}:${Date.now()}` }));
  });
  // One reading asked by hand at a time per post (Home's ⟳ and Publishing's button): a second press while it waits
  // returns that job; once it has run, a new press asks again.
  // `label` (from the numbers-due slip): the check-in this reading answers, "24h" and so on; without it the reading is "manual".
  router.post('/api/posts/:id/collect', async (req, res, { id }) => {
    const label = (await readJson(req, 1_000))?.label ?? 'manual';
    if (label !== 'manual' && !(typeof label === 'string' && /^\d{1,4}h$/.test(label))) throw invalid('Unknown check-in');
    ok(res, enqueue(db, { type: 'analytics.collect', payload: { postId: id, label }, idempotencyKey: `snap:manual:${id}`, allowRepeat: true }));
  });

  // ---- analytics ----
  // With the names of his series and the check-in ages: Results needs both and reads no settings of its own.
  router.get('/api/analytics/summary', (req, res) => {
    const settings = getSettings();
    ok(res, { ...dashboardSummary(db, settings), series: settings.series, checkInHours: settings.analytics.snapshotAgesHours });
  });
  // "Aaj ka plan" for Home (src/planning/brief.js): read now, from what the app already knows.
  router.get('/api/brief', (req, res) => ok(res, dailyBrief(db, getSettings())));
  // "Views kam kyun?": each published video's opening, watch and reach next to his own middle values (why-views.js).
  router.get('/api/analytics/why-views', (req, res) => ok(res, whyViews(db)));
  router.get('/api/analytics/compare', (req, res, params, url) => {
    const a = url.searchParams.get('a');
    const b = url.searchParams.get('b');
    if ((a === null) !== (b === null)) throw invalid('Provide both posts to compare.');
    ok(res, a === null ? { posts: comparisonPosts(db) } : postComparison(db, a, b));
  });
  router.post('/api/analytics/compare/:id/numbers', async (req, res, { id }) => {
    ok(res, saveComparisonNumbers(db, id, await readJson(req, 10_000)), 201);
  });
  // The curve, and where viewers left with what was on screen there (src/learning/retention-report.js).
  router.get('/api/analytics/posts/:id/retention', (req, res, { id }) => ok(res, { ...(retentionCurve(db, id) ?? {}), report: retentionReport(db, id) }));
  router.get('/api/analytics/definitions', (req, res) => ok(res, db.all('SELECT * FROM metric_definitions ORDER BY platform, metric')));
  router.post('/api/analytics/import', async (req, res) => {
    const b = await readJson(req, 3_000_000);
    ok(res, importMetricsCsv(db, b.csv, { dryRun: b.dryRun === true }));
  });
  // Posts made outside the app that you asked it to follow (Results → Published links).
  router.get('/api/tracked-links', (req, res) => ok(res, listTrackedLinks(db)));
  router.post('/api/tracked-links', async (req, res) => ok(res, addTrackedLink(db, await readJson(req)), 201));
  // At most one manual refresh per hour: extra clicks reuse it instead of spending more API quota.
  router.get('/api/tracked-links/sources', (req, res) => ok(res, trackedRefreshSources(db, secrets)));
  router.post('/api/tracked-links/refresh', (req, res) => ok(res, enqueue(db, { type: 'analytics.tracked_refresh', idempotencyKey: `tracked:manual:${new Date().toISOString().slice(0, 13)}`, maxAttempts: 1 })));
  router.post('/api/tracked-links/:id/numbers', async (req, res, { id }) => ok(res, recordTrackedNumbers(db, id, { values: (await readJson(req)).values, ages: getSettings().analytics.snapshotAgesHours ?? [] }), 201));
  router.del('/api/tracked-links/:id', (req, res, { id }) => ok(res, removeTrackedLink(db, id)));
  // Meri videos (Home): whatever is in data/uploads/my-videos, with the numbers of the posts that name a file.
  const myVideosDir = path.join(paths.uploads, MY_VIDEOS_FOLDER);
  router.get('/api/my-videos', async (req, res) => ok(res, { folder: myVideosDir, videos: await listMyVideos(db, { dir: myVideosDir, toUrl: (f) => mediaUrl(paths.data, f) }) }));
  router.put('/api/tracked-links/:id/video', async (req, res, { id }) => ok(res, linkMyVideo(db, id, (await readJson(req)).file, { dir: myVideosDir })));
  router.get('/api/analytics/observations/:postId', (req, res, { postId }) => ok(res, { raw: db.all("SELECT metric, value, collected_at, post_age_hours, snapshot_label, source FROM metric_observations WHERE post_id = ? AND metric != 'retention_curve' ORDER BY collected_at DESC LIMIT 500", postId), unavailable: db.all('SELECT * FROM metric_unavailable WHERE post_id = ?', postId) }));

  router.get('/api/experiments', (req, res) => {
    const cache = new Map();
    ok(res, db.all('SELECT * FROM experiments ORDER BY created_at DESC').map((e) => ({ ...e, variants: parseJson(e.variants_json, []), result: currentResult(db, e, cache), live: Boolean(liveSpec(e)) })));
  });
  // The experiments that run themselves (src/learning/experiments-live.js): each read now, in his words, with the rule
  // its likely winner suggests (a suggestion only: it changes nothing until he says haan).
  router.get('/api/experiments/live', (req, res) => ok(res, ensureLiveExperiments(db).map((exp) => {
    // Each read on its own: one that cannot be read says why, and the others still show.
    try {
      const result = ['planned', 'running'].includes(exp.status) ? analyzeExperiment(db, exp.id) : currentResult(db, exp);
      if (result) suggestFromResult(db, exp, result);
      const now = db.get('SELECT * FROM experiments WHERE id = ?', exp.id);
      return {
        id: now.id, name: now.name, hypothesis: now.hypothesis, status: now.status, source: liveSpec(now).source,
        ...liveSummary(db, now, result),
        rules: ruleOf(db, now).map((r) => ({ ...r, label: VARIANT_LABELS[r.variant] ?? r.variant, text: ruleDef(r.key)?.text ?? '' })),
      };
    } catch (err) {
      return { id: exp.id, name: exp.name, hypothesis: exp.hypothesis, status: exp.status, source: liveSpec(exp)?.source ?? null, lines: [], verdict: `Could not read this experiment: ${String(err.message).slice(0, 160)}`, next: null, rules: [] };
    }
  })));
  // "Ask your own videos" (own-answers.js). Looking counts the kept questions again and writes nothing else; keeping is his press.
  router.get('/api/learning/questions', (req, res) => {
    refreshOwn(db);
    ok(res, ownAnswers(db));
  });
  // The same answers for the one line on Ideas: a visit there counts no kept question again, so it writes nothing. They take about
  // a second on a long history, so they are worked out again only when a number, a post (dataMark)
  // or a question he keeps watching has changed.
  let worked = null;
  router.get('/api/learning/worked', (req, res) => {
    const mark = JSON.stringify([dataMark(db), db.all("SELECT status, variants_json FROM experiments WHERE variable LIKE 'own_%' ORDER BY id")]);
    if (worked?.mark !== mark) worked = { mark, answers: ownAnswers(db) };
    ok(res, worked.answers);
  });
  router.post('/api/learning/questions/:key/keep', (req, res, { key }) => ok(res, keepQuestion(db, key), 201));
  router.post('/api/experiments', async (req, res) => ok(res, createExperiment(db, await readJson(req)), 201));
  router.post('/api/experiments/:id/analyze', (req, res, { id }) => ok(res, analyzeExperiment(db, id)));
  router.post('/api/experiments/:id/status', async (req, res, { id }) => {
    const { status } = await readJson(req);
    if (!['planned', 'running', 'analyzed', 'stopped'].includes(status)) throw invalid('Unknown status');
    db.run('UPDATE experiments SET status = ? WHERE id = ?', status, id);
    ok(res, db.get('SELECT * FROM experiments WHERE id = ?', id));
  });

  // "AI Edit waits" rows are only the Telegram alert's once-per-wait marker (recording-route.js), not reports to read.
  // ?kind=weekly: the weekly reports alone (Results), which daily notes would otherwise push past the 30 rows.
  router.get('/api/reports', (req, res, params, url) => {
    const kinds = url.searchParams.get('kind') === 'weekly' ? "kind = 'weekly'" : "kind != 'aiedit_waiting'";
    ok(res, db.all(`SELECT id, kind, period_start, period_end, created_at, data_json FROM reports WHERE ${kinds} ORDER BY created_at DESC LIMIT 30`));
  });
  router.get('/api/reports/:id', (req, res, { id }) => {
    const r = db.get('SELECT * FROM reports WHERE id = ?', id);
    if (!r) throw notFound('Report');
    ok(res, shownReport(r));
  });
  router.post('/api/reports/weekly', (req, res) => ok(res, weeklyReport(db, getSettings()), 201));
  router.get('/api/recommendations', (req, res) => ok(res, shownRecommendations(db.all('SELECT * FROM recommendations ORDER BY created_at DESC LIMIT 30'))));

  router.get('/api/learning', (req, res) => {
    const rows = db.all('SELECT * FROM learning_log ORDER BY updated_at DESC').map((l) => ({ ...l, evidence: parseJson(l.evidence_json, []) }));
    ok(res, shownLog(rows, currentLearning(db, getSettings())));
  });
  router.post('/api/learning', async (req, res) => ok(res, upsertLearning(db, await readJson(req)), 201));

  // ---- community ----
  // Each row also says needsCheck: a reply the app was interrupted sending, or whose last send may have gone out (check the platform before sending again).
  router.get('/api/comments', (req, res, p, url) => ok(res, listComments(db, url.searchParams.get('status'), { waiting: url.searchParams.get('waiting') === '1' })));
  router.get('/api/comments/waiting', (req, res) => ok(res, countWaiting(db)));
  router.post('/api/comments/import', async (req, res) => ok(res, importComments(db, await readJson(req, 500_000)), 201));
  router.post('/api/comments/fetch', (req, res) => ok(res, enqueue(db, { type: 'community.fetch', idempotencyKey: `manual:comments:${Date.now()}` })));
  router.post('/api/comments/:id/draft', async (req, res, { id }) => ok(res, await draftReply({ db, secrets, settings: getSettings(), commentId: id })));
  const actorOf = (req) => (req.viaPhone ? 'phone' : 'laptop'); // who decided, for the audit log
  router.put('/api/comments/:id', async (req, res, { id }) => ok(res, updateComment(db, id, await readJson(req), { actor: actorOf(req) })));
  // Queues one send per comment (a failed one that provably posted nothing may be sent again); see queueReplySend.
  router.post('/api/comments/:id/send', async (req, res, { id }) => ok(res, queueReplySend(db, id, await readJson(req), { actor: actorOf(req) })));
  router.post('/api/comments/:id/topic', (req, res, { id }) => ok(res, topicFromComment(db, getSettings(), id), 201));

  // ---- keyword DM rules ----
  // :id is a video's content id or an image post's id (ip_…: its Instagram carousel).
  // GET  /api/content/:id/keyword-dm   — view rule, counts, last sends, published posts
  // PUT  /api/content/:id/keyword-dm   — save rule (keywords, message, publicReply, enabled)
  // POST /api/content/:id/keyword-dm/check — dry run (no sending)
  // POST /api/keyword-dm/run           — queue a run now
  // Whether a DM can go out at all: the switch in Setup, and Instagram connected with the comments permission.
  const dmReadiness = () => {
    const s = getSettings();
    const account = db.get("SELECT status, scopes_json FROM accounts WHERE platform = 'instagram'");
    const scopes = parseJson(account?.scopes_json, []);
    const globalEnabled = s.community.keywordDm?.enabled ?? false;
    const connected = account?.status === 'connected';
    const scope = scopes.includes('instagram_business_manage_comments');
    return { globalEnabled, connected, scope, canSend: Boolean(globalEnabled && connected && scope) };
  };
  router.get('/api/keyword-dm', (req, res) => ok(res, { ...dmReadiness(), videos: keywordDmList(db) }));
  router.get('/api/content/:id/keyword-dm', (req, res, { id }) => {
    if (!isRuleTarget(db, id)) throw notFound('Content item or image post');
    ok(res, { ...keywordDmView(db, id), ...dmReadiness() });
  });
  router.put('/api/content/:id/keyword-dm', async (req, res, { id }) => {
    const b = await readJson(req, 10_000);
    if (!Array.isArray(b?.keywords)) throw invalid('keywords must be a list');
    if (typeof b.message !== 'string') throw invalid('message must be text');
    if (b.publicReply != null && typeof b.publicReply !== 'string') throw invalid('publicReply must be text');
    if (b.everyComment != null && typeof b.everyComment !== 'boolean') throw invalid('everyComment must be true or false');
    // Switching a rule on is his own act here: only a real true turns it on.
    const publicReply = b.publicReply?.trim() ? b.publicReply.trim() : null;
    const message = b.message.trim();
    const now = keywordDmView(db, id).rule;
    // Not sent (a page opened before this option existed): it stays as saved, so switching off still works.
    const everyComment = b.everyComment == null ? now?.every_comment === 1 : b.everyComment === true;
    // From the paired phone a rule can only be switched off: a rule switched on, a new message, or "every comment",
    // keeps messaging people in his name after a lost phone is removed (like the other laptop-only changes in
    // src/web/phone.js).
    if (req.viaPhone) {
      const keywordsNow = b.keywords.length ? JSON.stringify(normalizeKeywords(b.keywords)) : '[]';
      const same = now && keywordsNow === now.keywords_json && message === now.message && publicReply === (now.public_reply ?? null) && everyComment === (now.every_comment === 1);
      if (!same || b.enabled === true) throw new AppError('laptop_only', 'From the phone a rule can only be switched off: change it or switch it on at the laptop', { status: 403 });
    }
    const rule = saveKeywordRule(db, { contentId: id, keywords: b.keywords, message, publicReply, enabled: b.enabled === true, everyComment });
    ok(res, rule);
  });
  router.put('/api/content/:id/dm-offer', async (req, res, { id }) => {
    const b = await readJson(req, 10_000);
    if (typeof b?.link !== 'string') throw invalid('link is required and must be a string');
    if (b.message != null && typeof b.message !== 'string') throw invalid('message must be a string');
    const result = saveDmOffer(db, getSettings(), id, { link: b.link, message: b.message ?? null }, { isPhone: req.viaPhone });
    ok(res, result);
  });
  router.post('/api/content/:id/keyword-dm/check', async (req, res, { id }) => {
    // The job's log speaks (message, data, level); the server's logger has a function per level.
    const log = (m, d, level = 'info') => ctx.log?.[level]?.(m, d);
    ok(res, await runKeywordDms({ db, secrets, settings: getSettings(), log, now: new Date(), dryRun: true, contentId: id }));
  });
  router.post('/api/keyword-dm/run', (req, res) => {
    // A run with the switch off would only say so in the job log: say it here instead.
    if (!dmReadiness().globalEnabled) throw conflict('Comment → DM is off', 'Switch it on in Setup → Advanced first.');
    ok(res, enqueue(db, { type: 'community.keyword_dm', payload: {}, idempotencyKey: `keyword-dm:manual:${Date.now()}`, maxAttempts: 1 }), 201);
  });

  router.get('/api/corrections', (req, res) => ok(res, db.all('SELECT * FROM corrections ORDER BY created_at DESC').map((c) => ({ ...c, affected: parseJson(c.affected_json, []), draft: parseJson(c.draft_json, {}) }))));
  router.post('/api/corrections', async (req, res) => ok(res, createCorrection(db, await readJson(req)), 201));
  router.post('/api/corrections/:id/status', async (req, res, { id }) => {
    const { status } = await readJson(req);
    if (!['review_required', 'applied', 'dismissed'].includes(status)) throw invalid('Unknown status');
    db.run('UPDATE corrections SET status = ? WHERE id = ?', status, id);
    ok(res, db.get('SELECT * FROM corrections WHERE id = ?', id));
  });
}
