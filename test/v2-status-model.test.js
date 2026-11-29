// R4-V2 P4-B3: the status model (public/v2/shared/status-model.js): every v1 DB state maps to exactly one stage, X5 priority,
// needsYou() counts distinct videos, failures split "one tap" / "the app retries". Dependency-free: node built-ins only
// (src/content/states.js has no package imports, so the test reads the REAL state machine and fails when a new state appears).
import test from 'node:test';
import assert from 'node:assert/strict';
import { STATES } from '../src/content/states.js';
import * as M from '../public/v2/shared/status-model.js';

const item = (state, extra = {}) => ({ id: `v_${state}`, title: `Video ${state}`, state, state_reason: '', updated_at: '2026-11-01T10:00:00.000Z', current_version_id: 'ver1', targetPlatforms: ['youtube', 'instagram'], ...extra });
const post = (platform, state, extra = {}) => ({ id: `p_${platform}_${state}`, content_id: 'v_x', platform, state, version_id: 'ver1', last_error: null, recovery_hint: null, updated_at: '2026-11-02T10:00:00.000Z', ...extra });
const job = (type, status = 'running', extra = {}) => ({ id: `j_${type}`, type, status, payload: { contentId: 'v_x' }, run_after: '2026-11-01T10:00:00.000Z', idempotency_key: null, last_error: null, ...extra });
const one = (state, { posts = [], jobs = [], learned = false, extra = {} } = {}) => {
  const id = `v_${state}`;
  const [v] = M.buildVideos({ items: [item(state, extra)], posts: posts.map((p) => ({ ...p, content_id: id })), jobs: jobs.map((j) => ({ ...j, payload: { contentId: id } })), learned: learned ? [id] : [] });
  return v;
};

// ---------- the stage table ----------
const EXPECTED = Object.freeze({
  idea: 'idea', researched: 'idea', scripted: 'record', rendered: 'review', review_required: 'review', approved: 'ready',
  scheduled: 'scheduled', uploading: 'publishing', published: 'live', failed: 'editing', rejected: 'record', expired: 'idea', cancelled: null,
});

test('every DB state of the v1 state machine has an expected stage in this test (a new state fails here first)', () => {
  assert.deepEqual([...STATES].sort(), Object.keys(EXPECTED).sort());
});

test('every v1 DB state maps to exactly one stage (cancelled to none), alone, with an unrelated job and with posts', () => {
  // toVideo, not buildVideos: buildVideos drops cancelled items before they can be staged
  const direct = (state, extra = {}) => M.toVideo(item(state), extra);
  for (const state of STATES) {
    const stages = [
      M.stage(direct(state)),
      M.stage(direct(state, { jobs: [job('analytics.collect')] })),
      M.stage(direct(state, { posts: [post('youtube', 'published')] })),
    ];
    for (const s of stages) assert.ok(s === null || M.STAGES.includes(s), `${state} gave ${s}`);
  }
  for (const [state, want] of Object.entries(EXPECTED)) assert.equal(M.stage(direct(state)), want, state);
});

test('an unknown state is shown as an idea (visible), never dropped', () => {
  assert.equal(M.stage(one('archived')), 'idea');
  assert.equal(M.buildVideos({ items: [item('archived')] }).length, 1);
});

test('buildVideos drops cancelled items, keeps the input order and never mutates its input', () => {
  const items = Object.freeze([Object.freeze(item('approved')), Object.freeze(item('cancelled', { id: 'gone' })), Object.freeze(item('idea', { id: 'b' }))]);
  const videos = M.buildVideos({ items, posts: Object.freeze([]), jobs: Object.freeze([]) });
  assert.deepEqual(videos.map((v) => v.id), ['v_approved', 'b']);
  assert.ok(Object.isFrozen(videos[0]));
});

test('lang: a Hinglish video carries lang "hi-Latn" for the lang attribute of its title; every other language is empty (P4-B2-NEEDS)', () => {
  assert.equal(M.toVideo(item('idea', { language: 'hinglish' })).lang, 'hi-Latn');
  assert.equal(one('published', { extra: { language: 'hinglish' } }).lang, 'hi-Latn', 'through buildVideos too');
  for (const language of ['en', 'hi', '', null, undefined]) assert.equal(M.toVideo(item('idea', { language })).lang, '', `language ${String(language)}`);
  assert.ok(Object.isFrozen(M.toVideo(item('idea', { language: 'hinglish' }))));
});

test('live means at least one platform has it: uploading, scheduled, approved or failed with a published post is live', () => {
  // the server moves the state with the LAST platform's event (publisher.js moveContent): while Instagram uploads after YouTube went live, the state says uploading
  for (const state of ['uploading', 'scheduled', 'approved', 'failed']) {
    const v = one(state, { posts: [post('youtube', 'published'), post('instagram', state === 'uploading' ? 'uploading' : 'scheduled')] });
    assert.equal(M.stage(v), 'live', state);
  }
  // with nothing published the state decides, as before
  assert.equal(M.stage(one('uploading', { posts: [post('youtube', 'uploading')] })), 'publishing');
  assert.equal(M.stage(one('scheduled', { posts: [post('youtube', 'scheduled')] })), 'scheduled');
  assert.equal(M.stage(one('approved', { posts: [post('youtube', 'failed')] })), 'ready');
  assert.equal(M.stage(one('uploading', { posts: [post('youtube', 'published')], learned: true })), 'learned', 'learned still follows live');
  // a published post of another version does not make this version live
  assert.equal(M.stage(one('uploading', { posts: [post('youtube', 'published', { version_id: 'ver0' })] })), 'publishing');
});

test('learned moves a published video to learned, and only a published one', () => {
  assert.equal(M.stage(one('published', { learned: true })), 'learned');
  assert.equal(M.stage(one('approved', { learned: true })), 'ready');
});

test('failed: with posts it is a publishing failure (ready + fix), without posts a render failure (editing + fix)', () => {
  const pub = one('failed', { posts: [post('youtube', 'failed', { last_error: 'boom' })] });
  assert.equal(M.stage(pub), 'ready');
  assert.equal(M.overlay(pub).kind, 'fix');
  const render = one('failed', { extra: { state_reason: 'Render failed: out of memory' } });
  assert.equal(M.stage(render), 'editing');
  assert.deepEqual(M.failures(render).map((f) => [f.source, f.oneTap, f.fix]), [['render', true, 'retry']]);
});

// ---------- jobs move only the states before approval ----------
test('a script job reads as writing; a making job reads as editing; both only before approval', () => {
  assert.equal(M.stage(one('idea', { jobs: [job('content.script', 'queued')] })), 'writing');
  assert.equal(M.stage(one('researched', { jobs: [job('content.script')] })), 'writing');
  assert.equal(M.stage(one('scripted', { jobs: [job('content.script')] })), 'writing');
  assert.equal(M.stage(one('scripted', { jobs: [job('takes.join')] })), 'editing');
  assert.equal(M.stage(one('scripted', { jobs: [job('voice.poll')] })), 'editing');
  assert.equal(M.stage(one('rendered', { jobs: [job('content.qc', 'queued')] })), 'editing');
  assert.equal(M.stage(one('review_required', { jobs: [job('content.render')] })), 'editing');
  assert.equal(M.stage(one('approved', { jobs: [job('content.render')] })), 'ready');
  assert.equal(M.stage(one('published', { jobs: [job('content.fb_version')] })), 'live');
  assert.equal(M.stage(one('scripted', { jobs: [job('content.covers')] })), 'record', 'covers do not move a video');
});

test('only queued, running and paused jobs count; a finished or failed job is ignored', () => {
  for (const status of ['succeeded', 'failed', 'cancelled']) assert.equal(M.stage(one('scripted', { jobs: [job('takes.join', status)] })), 'record', status);
  assert.equal(M.stage(one('scripted', { jobs: [job('takes.join', 'paused')] })), 'editing');
});

test('a job of another video never moves this one', () => {
  const [v] = M.buildVideos({ items: [item('scripted', { id: 'mine' })], jobs: [{ ...job('takes.join'), payload: { contentId: 'other' } }] });
  assert.equal(M.stage(v), 'record');
});

// ---------- waiting overlay ----------
test('wait overlay: a paused job, a quota wait, a paused worker; nothing when the video has no active job', () => {
  assert.deepEqual(M.overlay(one('scripted', { jobs: [job('takes.join', 'paused')] })), { kind: 'wait', why: 'paused', until: null });
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const quota = one('scripted', { jobs: [job('content.script', 'queued', { idempotency_key: 'quota:abc', run_after: later })] });
  assert.deepEqual(M.overlay(quota), { kind: 'wait', why: 'quota', until: later });
  const net = one('researched', { jobs: [job('content.script', 'queued', { idempotency_key: 'net:abc:2', run_after: later })] });
  assert.deepEqual(M.overlay(net), { kind: 'wait', why: 'network', until: later }, 'no internet: the script waits and says so, not "writing, about 1 minute"');
  const netDue = one('researched', { jobs: [job('content.script', 'queued', { idempotency_key: 'net:abc:2', run_after: new Date(Date.now() - 1000).toISOString() })] });
  assert.equal(M.overlay(netDue), null, 'when the retry is due it is just writing again');
  const running = one('scripted', { jobs: [job('takes.join', 'queued')] });
  assert.equal(M.overlay(running), null);
  assert.deepEqual(M.overlay(running, { workerPaused: true }), { kind: 'wait', why: 'worker', until: null });
  assert.equal(M.overlay(one('scripted'), { workerPaused: true }), null);
});

test('wait overlay: a failure the app retries by itself reads as a retry wait, not as a fix', () => {
  const v = one('scheduled', { posts: [post('instagram', 'scheduled', { last_error: 'Instagram asked to wait (retrying)' })] });
  assert.deepEqual(M.overlay(v), { kind: 'wait', why: 'retry', until: null });
});

test('fix beats wait', () => {
  const v = one('published', { posts: [post('instagram', 'failed')], jobs: [job('content.fb_version', 'paused')] });
  assert.equal(M.overlay(v, { workerPaused: true }).kind, 'fix');
});

// ---------- failures: one tap or the app retries ----------
test('failures: failed, missed and held posts need one tap; fix names the action', () => {
  const v = one('published', { posts: [
    post('youtube', 'published'),
    post('instagram', 'failed', { last_error: 'Instagram could not process the video' }),
    post('facebook', 'failed', { last_error: 'This video is longer than a Facebook Reel can be' }),
  ] });
  const f = M.failures(v);
  assert.deepEqual(f.map((x) => [x.platform, x.oneTap, x.fix]), [['instagram', true, 'retry'], ['facebook', true, 'make90']]);
  assert.ok(f.every((x) => x.source === 'post' && x.why.length > 10));
  assert.equal(M.failures(one('published', { posts: [post('youtube', 'missed')] }))[0].fix, 'retry');
  const held = M.failures(one('approved', { posts: [post('youtube', 'held_for_review')] }))[0];
  assert.deepEqual([held.oneTap, held.fix], [true, 'open']);
});

test('failures: an open post with a recorded error is retried by the app (not one tap); without an error it is no failure', () => {
  for (const state of ['pending', 'scheduled', 'uploading', 'scheduled_remote']) {
    const [f] = M.failures(one('scheduled', { posts: [post('instagram', state, { last_error: 'Instagram asked to wait (retrying)' })] }));
    assert.equal(f.oneTap, false, state);
  }
  assert.deepEqual(M.failures(one('scheduled', { posts: [post('instagram', 'scheduled')] })), []);
});

test('failures: published, stuck and exported posts are not failures here', () => {
  for (const state of ['published', 'needs_reconciliation', 'processing_remote', 'uploaded_private', 'uploaded_unlisted', 'exported', 'cancelled']) {
    assert.deepEqual(M.failures(one('published', { posts: [post('youtube', state, { last_error: 'old' })] })), [], state);
  }
});

test('failures: only the newest post of a platform and only the current version count', () => {
  const v = one('published', { posts: [
    post('youtube', 'failed', { id: 'old', updated_at: '2026-11-01T00:00:00.000Z' }),
    post('youtube', 'published', { id: 'new', updated_at: '2026-11-02T00:00:00.000Z' }),
    post('instagram', 'failed', { id: 'other-version', version_id: 'ver0' }),
  ] });
  assert.deepEqual(M.failures(v), []);
  assert.deepEqual(v.posts.map((p) => p.id), ['new']);
});

// ---------- needsYou: distinct videos ----------
test('needsYou: record, review and ready, plus one-tap failures; a video with two failures counts once; auto retries do not count', () => {
  const items = [
    item('scripted', { id: 'a' }), item('review_required', { id: 'b' }), item('approved', { id: 'c' }), item('idea', { id: 'd' }),
    item('published', { id: 'e' }), item('published', { id: 'f' }), item('published', { id: 'g' }), item('scheduled', { id: 'h' }),
  ];
  const posts = [
    post('instagram', 'failed', { content_id: 'e', id: 'e1' }), post('facebook', 'failed', { content_id: 'e', id: 'e2' }),
    post('instagram', 'scheduled', { content_id: 'f', id: 'f1', last_error: 'busy (retrying)' }),
    post('youtube', 'published', { content_id: 'g', id: 'g1' }),
  ];
  const videos = M.buildVideos({ items, posts });
  assert.deepEqual(M.needsYou(videos).map((v) => v.id), ['a', 'b', 'c', 'e']);
  assert.equal(new Set(M.needsYou(videos).map((v) => v.id)).size, M.needsYou(videos).length);
});

// ---------- counts ----------
test('counts: every frame key is present, publishing joins scheduled, learned joins live, cancelled is not counted', () => {
  const videos = M.buildVideos({ items: [item('idea', { id: 'i' }), item('scheduled', { id: 's' }), item('uploading', { id: 'u' }), item('published', { id: 'l' }), item('published', { id: 'n' }), item('cancelled', { id: 'x' })], learned: ['n'] });
  const c = M.counts(videos);
  assert.deepEqual(Object.keys(c), ['idea', 'writing', 'record', 'editing', 'review', 'ready', 'scheduled', 'live']);
  assert.deepEqual(c, { idea: 1, writing: 0, record: 0, editing: 0, review: 0, ready: 0, scheduled: 2, live: 2 });
  assert.equal(M.countsTotal(c), 5);
  assert.deepEqual(M.counts([]), { idea: 0, writing: 0, record: 0, editing: 0, review: 0, ready: 0, scheduled: 0, live: 0 });
});

test('groupByFrame has all eight keys as arrays and matches counts()', () => {
  const videos = M.buildVideos({ items: STATES.map((s) => item(s, { id: `id_${s}` })) });
  const g = M.groupByFrame(videos);
  assert.deepEqual(Object.keys(g), M.FRAMES.map((f) => f.key));
  const c = M.counts(videos);
  for (const k of Object.keys(c)) assert.equal(g[k].length, c[k], k);
});

// ---------- nextAction: X5 ----------
const ov = (extra = {}) => ({ alerts: [], worker: { running: true }, ...extra });
const mk = (specs) => M.buildVideos({ items: specs.map(([id, state, at]) => item(state, { id, updated_at: at ?? '2026-11-01T00:00:00.000Z' })) });
const STOP = { level: 'danger', text: 'Emergency stop is ON — nothing will be published.', action: 'operations' };

test('X5: stopped beats everything, then the account block, then ready, review, record, none', () => {
  const all = mk([['r', 'approved'], ['v', 'review_required'], ['c', 'scripted']]);
  assert.equal(M.nextAction({ videos: all, overview: ov({ alerts: [STOP] }) }).kind, 'stopped');
  const none = { youtube: { status: 'expired' }, instagram: { status: 'disconnected' }, facebook: { status: 'disconnected' } };
  const settings = { publishing: { platforms: ['youtube', 'instagram'] } };
  const blocked = M.nextAction({ videos: all, overview: ov(), accounts: none, settings });
  assert.equal(blocked.kind, 'account');
  assert.deepEqual(blocked.platforms, ['youtube', 'instagram']);
  assert.equal(M.nextAction({ videos: all, overview: ov() }).kind, 'ready', 'no accounts given: not blocked');
  assert.equal(M.nextAction({ videos: all.filter((v) => v.id !== 'r'), overview: ov() }).kind, 'review');
  assert.equal(M.nextAction({ videos: all.filter((v) => v.id === 'c'), overview: ov() }).kind, 'record');
  assert.deepEqual(M.nextAction({ videos: mk([['i', 'idea'], ['l', 'published']]), overview: ov() }), { kind: 'none', video: null, count: 0, platforms: [] });
});

test('X5: one connected enabled target is enough; the account block needs an enabled target', () => {
  const v = mk([['r', 'approved']]);
  const settings = { publishing: { platforms: ['youtube', 'instagram'] } };
  const some = { youtube: { status: 'connected' }, instagram: { status: 'expired' }, facebook: { status: 'connected' } };
  assert.equal(M.nextAction({ videos: v, overview: ov(), accounts: some, settings }).kind, 'ready');
  // Facebook follows Instagram (a Page post is offered when Instagram is a target), so with both targets Facebook alone is enough.
  assert.equal(M.nextAction({ videos: v, overview: ov(), accounts: some, settings: { publishing: { platforms: ['facebook'] } } }).kind, 'ready');
  const ytOnly = M.buildVideos({ items: [item('approved', { id: 'yt', targetPlatforms: ['youtube'] })] });
  const noTarget = M.nextAction({ videos: ytOnly, overview: ov(), accounts: some, settings: { publishing: { platforms: ['facebook'] } } });
  assert.deepEqual([noTarget.kind, noTarget.platforms], ['account', ['youtube']], 'the only target is not enabled');
});

test('X5: the video that waited longest is first and count says how many are at that stage', () => {
  const v = mk([['new', 'scripted', '2026-11-05T00:00:00.000Z'], ['old', 'scripted', '2026-11-01T00:00:00.000Z'], ['mid', 'scripted', '2026-11-03T00:00:00.000Z']]);
  const a = M.nextAction({ videos: v, overview: ov() });
  assert.deepEqual([a.kind, a.video.id, a.count], ['record', 'old', 3]);
});

// ---------- problems ----------
const ALERT = (text, level = 'warn', action = 'operations') => ({ level, text, action });

test('problems: stopped, failed uploads, paused work in the v5 order; danger before warning', () => {
  const videos = M.buildVideos({
    items: [item('published', { id: 'e' }), item('published', { id: 'f' })],
    posts: [post('instagram', 'failed', { content_id: 'e', id: 'e1' }), post('facebook', 'failed', { content_id: 'e', id: 'e2' }), post('instagram', 'scheduled', { content_id: 'f', id: 'f1', last_error: 'busy (retrying)' })],
  });
  const rows = M.problems(ov({ worker: { running: false }, alerts: [ALERT('Background work is paused. Resume it on the System page.'), ALERT('Posts that failed: 2.', 'danger', 'publishing'), STOP] }), { videos });
  assert.deepEqual(rows.map((r) => r.id), ['stopped', 'uploads', 'worker-paused']);
  assert.deepEqual(rows.map((r) => r.severity), ['danger', 'danger', 'warning']);
  assert.equal(rows[1].short, '3 uploads failed · 2 need you');
  assert.equal(rows[1].detail, '2 need one tap from you; the app retries the other 1 by itself.');
  assert.deepEqual(rows[1].button, { label: 'Fix uploads', action: 'uploads' });
  assert.deepEqual(rows[0].button, { label: 'Release', action: 'release' });
  assert.deepEqual(rows[2].button, { label: 'Resume', action: 'resume' });
});

test('problems: only retried failures say See uploads; none failed gives no uploads row', () => {
  const only = M.buildVideos({ items: [item('published', { id: 'f' })], posts: [post('instagram', 'scheduled', { content_id: 'f', last_error: 'busy (retrying)' })] });
  const [row] = M.problems(ov(), { videos: only });
  assert.equal(row.short, '1 upload failed');
  assert.equal(row.detail, 'None need you; the app retries all 1 by itself.');
  assert.equal(row.button.label, 'See uploads');
  assert.deepEqual(M.problems(ov(), { videos: M.buildVideos({ items: [item('published', { id: 'g' })] }) }), []);
});

test('problems: an overview that only has the server count keeps that count; the paused worker appears once', () => {
  const rows = M.problems(ov({ worker: { running: false }, alerts: [ALERT('Posts that failed: 6.', 'danger', 'publishing'), ALERT('Background work is paused. Resume it on the System page.')] }));
  assert.deepEqual(rows.map((r) => r.id), ['uploads', 'worker-paused']);
  assert.equal(rows[0].short, '6 uploads failed');
  assert.equal(rows.filter((r) => r.id === 'worker-paused').length, 1);
});

test('problems: a paused worker without an alert is still a problem; a running worker is not', () => {
  // workerPaused=true (ops flag) → Resume row, regardless of running state
  assert.deepEqual(M.problems(ov(), { workerPaused: true }).map((r) => r.id), ['worker-paused']);
  // worker.running=false but ops flag is false → "not running" row (crashed; Restart, not Resume)
  assert.deepEqual(M.problems(ov({ worker: { running: false } })).map((r) => r.id), ['worker-not-running']);
  assert.deepEqual(M.problems(ov()), []);
  assert.deepEqual(M.problems(null), []);
});

test('problems: every other alert becomes a row with a link; sign-in alerts offer Reconnect; nothing is dropped', () => {
  const rows = M.problems(ov({ alerts: [
    ALERT('YouTube sign-in has ended. Reconnect now; it takes about 1 minute.', 'danger', 'publishing'),
    ALERT('Instagram sign-in ends Sun 8 Nov. Reconnect now; it takes about 1 minute.', 'warn', 'publishing'),
    ALERT('Background jobs that failed in the last 24 hours: 7.'),
    ALERT('Posts held for your review: 1.', 'warn', 'publishing'),
  ] }));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.severity), ['danger', 'warning', 'warning', 'warning']);
  assert.deepEqual(rows[0].button, { label: 'Reconnect', href: '#/settings/accounts' });
  assert.deepEqual(rows[1].button, { label: 'Reconnect', href: '#/settings/accounts' });
  assert.deepEqual(rows[2].button, { label: 'Open', href: '#/operations' });
  assert.match(rows[0].short, /YouTube sign-in has ended/);
  assert.ok(rows.every((r) => r.icon && r.id));
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'ids are unique');
});

test('news alerts (action research, the Ideas lane) are not problems and are not counted; newsAlerts() lists them', () => {
  const o = ov({ alerts: [ALERT('Big story not found in Ideas: "Chips ban".', 'warn', 'research'), ALERT('Disk is nearly full.')] });
  assert.deepEqual(M.problems(o).map((r) => r.id), ['alert-1']);
  assert.deepEqual(M.newsAlerts(o).map((a) => a.text), ['Big story not found in Ideas: "Chips ban".']);
  assert.equal(M.snapshot({ videos: [], overview: o }).problemCount, 1);
  assert.deepEqual(M.newsAlerts(null), []);
});

test('problems: held posts are replaced by the uploads row when the posts are known', () => {
  const videos = M.buildVideos({ items: [item('approved', { id: 'h' })], posts: [post('youtube', 'held_for_review', { content_id: 'h' })] });
  const rows = M.problems(ov({ alerts: [ALERT('Posts held for your review: 1.', 'warn', 'publishing')] }), { videos });
  assert.deepEqual(rows.map((r) => r.id), ['uploads']);
});

test('the model never mutates what it is given', () => {
  const overview = Object.freeze({ alerts: Object.freeze([Object.freeze(STOP)]), worker: Object.freeze({ running: false }) });
  const videos = M.buildVideos({ items: [item('approved')] });
  assert.doesNotThrow(() => { M.problems(overview, { videos }); M.nextAction({ videos, overview }); M.snapshot({ videos, overview }); });
});

// ---------- a video back in review, or re-approved: the failures of the OLD approval are not this video's problem (9 Nov) ----------
// publisher.js: a post is retried only with the approval it was made with; a new approval re-binds the post on publish. So the Try again of
// an old post can only fail, and the list, Today and the counts must say what the video page says.
const old = (platform, state) => post(platform, state, { approval_id: 'old', last_error: 'Held: 3 sources were unverifiable' });

test('failures: a video that is back in review has no upload failures to fix (its approval is the next step); a failed render still counts', () => {
  const back = one('review_required', { posts: [old('youtube', 'held_for_review'), old('instagram', 'failed')] });
  assert.deepEqual(M.failures(back), []);
  assert.equal(M.overlay(back), null);
  assert.equal(M.stage(back), 'review');
  assert.equal(M.needsYou([back]).length, 1, 'still waiting for him, as a review');
  const failedRender = one('failed', { extra: { current_version_id: 'ver1' } });
  assert.equal(M.failures(failedRender)[0].source, 'render');
});

test('failures: after a new approval, a one-tap post made with an older approval is stale and not a failure; a current or unknown one stays', () => {
  const posts = [old('youtube', 'held_for_review'), post('instagram', 'failed', { approval_id: 'new' }), post('facebook', 'failed', { approval_id: null })];
  const v = one('approved', { posts, extra: { approvalId: 'new', targetPlatforms: ['youtube', 'instagram', 'facebook'] } });
  assert.deepEqual(M.failures(v).map((f) => f.platform).sort(), ['facebook', 'instagram'], 'youtube is stale; instagram is a real failure of this approval; facebook has no approval to compare');
  const unknown = one('approved', { posts: [old('youtube', 'held_for_review')] });
  assert.deepEqual(M.failures(unknown).map((f) => f.platform), ['youtube'], 'no approval known for the video: nothing is hidden');
  const onlyStale = one('approved', { posts: [old('youtube', 'held_for_review')], extra: { approvalId: 'new' } });
  assert.equal(M.overlay(onlyStale), null);
  assert.equal(M.stage(onlyStale), 'ready');
});

test('failures: the counts do not move when a stale failure is dropped (the video is still in Review or Ready, so still Needs you)', () => {
  const stale = one('approved', { posts: [old('youtube', 'held_for_review')], extra: { approvalId: 'new' } });
  const real = one('approved', { posts: [post('youtube', 'failed', { approval_id: 'new' })], extra: { approvalId: 'new', id: 'v_real' } });
  assert.equal(M.needsYou([stale, real]).length, 2);
  assert.equal(M.counts([stale, real]).ready, 2);
});

test('status box: a script waiting for the internet says so (no "writing, about 1 minute")', () => {
  const later = new Date(Date.now() + 120_000).toISOString();
  const video = one('researched', { jobs: [job('content.script', 'queued', { idempotency_key: 'net:abc:1', run_after: later })] });
  const over = M.overlay(video);
  assert.equal(over.why, 'network');
});

test('problems: AI is paused — adds a warning row with an href to the AI settings field', () => {
  const future = new Date(Date.now() + 3_600_000).toISOString(); // 1 h from now
  const aiPause = { model: 'claude-3-5-sonnet', reason: 'daily limit reached', until: future };
  const rows = M.problems(null, { aiPause });
  const row = rows.find((r) => r.id === 'ai-paused');
  assert.ok(row, 'an ai-paused row is present');
  assert.equal(row.severity, 'warning');
  assert.ok(row.button?.href?.includes('ai.provider'), 'button links to the AI provider field');
  // The free AIs keep working during a pause (src/ai/llm.js), so the row must not claim that everything stops.
  assert.ok(!/are off/.test(row.detail), `detail does not say the work is off: ${row.detail}`);
  assert.match(row.detail, /free AIs/);
});

test('problems: AI pause has expired — no ai-paused row', () => {
  const past = new Date(Date.now() - 1000).toISOString(); // 1 s ago
  const aiPause = { model: 'claude-3-5-sonnet', reason: 'daily limit', until: past };
  const rows = M.problems(null, { aiPause });
  assert.ok(!rows.some((r) => r.id === 'ai-paused'), 'no ai-paused row when pause has expired');
  // null until → no row
  const rows2 = M.problems(null, { aiPause: { model: 'x', until: null } });
  assert.ok(!rows2.some((r) => r.id === 'ai-paused'), 'no ai-paused row when until is null');
});

test('problems: worker explicitly paused → "Paused" row with Resume; worker not running but not paused → "not running" row without Resume', () => {
  // Worker paused via ops flag
  const rows1 = M.problems(null, { workerPaused: true });
  const paused = rows1.find((r) => r.id === 'worker-paused');
  assert.ok(paused, 'paused row present when workerPaused=true');
  assert.equal(paused.button?.action, 'resume', 'Resume action present');

  // Worker not running but ops flag is false (crashed, never started)
  const overview = { worker: { running: false }, alerts: [] };
  const rows2 = M.problems(overview, { workerPaused: false });
  assert.ok(!rows2.some((r) => r.id === 'worker-paused'), 'no "paused" row when worker is not running but flag is false');
  const notRunning = rows2.find((r) => r.id === 'worker-not-running');
  assert.ok(notRunning, '"not running" row present');
  assert.ok(!notRunning.button || notRunning.button?.action !== 'resume', 'no Resume action when worker is not running');
});
