// R4-V2 P4-B1: the Today route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document. The page loads through today.api.js (shared query + shared app data),
// paints through today.view.js, and repaints when the shared app data changes (the jobs poller, an action) without losing what he opened.
//
// The ONE line the merge captain adds to ROUTES in public/v2/core/routes.js (it replaces the legacy `today` row):
//   { key: 'today', nav: 'today', title: S.titles.today, match: named('today'), kind: 'v2', load: () => import('../features/today/today.route.js') },
// and the one line in public/v2/css/v2.css (after the components imports):
//   @import url('./features/today.css') layer(features);
import { announce } from '../../core/a11y.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { failures, stage as stageOf } from '../../shared/status-model.js';
import { STRINGS as S } from '../../strings/en.js';
import { loadToday, buildToday, publishInput } from './today.api.js';
import { todayHtml, errorHtml, paint, changedStages, bindToday } from './today.view.js';

const T = S.today;
const PLATFORM_NAME = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'today', nav: 'today', title: S.titles.today, match: (p) => p.name === 'today', kind: 'v2', load: () => import('./today.route.js') });

/** The first video with an upload that needs one tap from him; the list of ready videos when there is none. */
export function uploadsTarget(videos) {
  const hit = videos.find((v) => failures(v).some((f) => f.oneTap));
  return hit ? `#/videos/${encodeURIComponent(hit.id)}` : '#/videos?stage=ready';
}

const nextReview = (videos) => {
  const v = videos.find((x) => stageOf(x) === 'review');
  return v ? { id: v.id, short: v.title } : null;
};

/** deps (tests): appData, api, go(hash), say(kind, text), load (loadToday), importSheet(). */
export async function render(pageEl, rest, params, deps = {}) {
  const appData = deps.appData ?? getAppData();
  const call = deps.api ?? lazyApi;
  const say = deps.say ?? announce;
  const go = deps.go ?? ((hash) => { globalThis.location.hash = hash; });
  const load = deps.load ?? loadToday;
  const importSheet = deps.importSheet ?? (() => import('../../shared/publish-sheet.js'));

  let alive = true;
  let inputs = null;
  let model = null;
  let signature = '';
  let ui = Object.freeze({ published: null, flash: {} });
  let inflight = null;

  function show(next) {
    const sig = JSON.stringify({ ...next, snapshot: null, published: ui.published });
    if (sig === signature) return;
    const prev = model;
    model = next;
    signature = sig;
    ui = Object.freeze({ ...ui, flash: changedStages(prev?.film.counts, next.film.counts) });
    paint(pageEl, todayHtml(next, ui), { prevCounts: prev?.film.counts ?? null, counts: next.film.counts });
  }

  function fail(err) {
    if (!alive || err?.name === 'AbortError') return;
    if (!model) { signature = ''; paint(pageEl, errorHtml(T.loadFailed)); }
    say('assertive', T.loadFailed);
  }

  /** One load at a time: a change that arrives meanwhile shares it. */
  function refresh() {
    inflight ??= (async () => {
      try {
        inputs = await load({ appData });
        if (alive) show(buildToday(inputs));
      } catch (err) { fail(err); }
    })().finally(() => { inflight = null; });
    return inflight;
  }

  const reload = () => appData.load({ force: true });
  const post = (path, body, said) => async () => { await call('POST', path, body); await reload(); say('polite', said); };

  async function publish() {
    const video = model.hero.video;
    if (!inputs.settings?.publishing) throw new Error('Settings are not loaded');
    const { openPublish } = await importSheet();
    const { closed } = openPublish(publishInput(video, { accounts: inputs.accounts, settings: inputs.settings, detail: inputs.detail }));
    const result = await closed;
    if (!result) return;
    const went = result.mode === 'now';
    if (went) ui = Object.freeze({ ...ui, published: { title: video.title, platforms: video.targets.map((p) => PLATFORM_NAME[p] ?? p), next: nextReview(model.snapshot.videos.filter((v) => v.id !== video.id)) } });
    await reload();
    say('polite', went ? T.done.published : T.done.scheduled);
    if (went) { const h = pageEl.querySelector('#h-next'); h?.setAttribute('tabindex', '-1'); h?.focus({ preventScroll: true }); }
  }

  const actions = {
    publish,
    release: post('/api/ops/emergency-stop', { on: false }, T.done.released),
    resume: post('/api/ops/pause', { component: 'worker', paused: false }, T.done.resumed),
    uploads: () => { say('polite', T.uploads.open); go(uploadsTarget(model.snapshot.videos)); },
    ackpub: () => { ui = Object.freeze({ ...ui, published: null }); signature = ''; show(model); },
    retry: () => refresh(),
  };

  pageEl.setAttribute('data-screen', 'today');
  bindToday(pageEl, actions, () => say('assertive', T.done.failed));
  await refresh();
  const off = appData.store.subscribe((next, prev) => { if (next.snapshot !== prev.snapshot) refresh(); });
  return { destroy: () => { alive = false; off(); } };
}
