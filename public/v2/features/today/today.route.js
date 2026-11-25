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
import { isLaptopHost } from '../../shared/laptop-host.js';
import { loadToday, buildToday, publishInput } from './today.api.js';
import { todayHtml, errorHtml, paint, changedStages, bindToday } from './today.view.js';
import { failText } from '../../core/request.js';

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

const askConfirm = async (options) => (await import('../../ui/confirm-dialog.js')).confirmDialog(options);

/** deps (tests): appData, api, go(hash), say(kind, text), load (loadToday), importSheet(), confirm(options), fire(event), hostname. */
export async function render(pageEl, rest, params, deps = {}) {
  // On the phone address Release and Resume are shown unavailable (the server refuses them there). No address at all (a test) is the laptop.
  const host = deps.hostname ?? globalThis.location?.hostname;
  const laptop = host === undefined || isLaptopHost(host);
  const appData = deps.appData ?? getAppData();
  const call = deps.api ?? lazyApi;
  const say = deps.say ?? announce;
  const go = deps.go ?? ((hash) => { globalThis.location.hash = hash; });
  const load = deps.load ?? loadToday;
  const ask = deps.confirm ?? askConfirm;
  const fire = deps.fire ?? ((event) => globalThis.dispatchEvent?.(event)); // the shell's top-bar pill listens on the window
  const importSheet = deps.importSheet ?? (() => import('../../shared/publish-sheet.js'));

  let alive = true;
  let inputs = null;
  let model = null;
  let signature = '';
  let ui = Object.freeze({ published: null, flash: {}, status: null });
  let inflight = null;

  function show(next) {
    const sig = JSON.stringify({ ...next, snapshot: null, published: ui.published, status: ui.status });
    if (sig === signature) return;
    const prev = model;
    model = next;
    signature = sig;
    ui = Object.freeze({ ...ui, flash: changedStages(prev?.film.counts, next.film.counts) });
    paint(pageEl, todayHtml(next, ui), { prevCounts: prev?.film.counts ?? null, counts: next.film.counts });
  }

  /** What happened, written on the page AND said to a screen reader (the live regions are invisible). */
  function report(tone, text) {
    ui = Object.freeze({ ...ui, status: { tone, text } });
    if (model) show(model);
    say(tone === 'error' ? 'assertive' : 'polite', text);
  }

  function fail(err) {
    if (!alive || err?.name === 'AbortError') return;
    const what = failText(err, T.loadFailed);
    if (model) { report('error', what); return; } // the last good page stays, with the reason written on it
    signature = '';
    paint(pageEl, errorHtml(what));
    say('assertive', what);
  }

  /** One load at a time: a change that arrives meanwhile shares it. */
  function refresh() {
    inflight ??= (async () => {
      try {
        inputs = await load({ appData });
        if (alive) show(buildToday(inputs, { laptop }));
      } catch (err) { fail(err); }
    })().finally(() => { inflight = null; });
    return inflight;
  }

  const reload = () => appData.load({ force: true });
  async function release(el) {
    const C = T.confirmRelease;
    if (!await ask({ title: C.title, body: C.body, confirmLabel: C.confirm, cancelLabel: C.cancel, opener: el })) return; // Cancel is the default
    const ops = await call('POST', '/api/ops/emergency-stop', { on: false });
    fire(new CustomEvent('app:estop-changed', { detail: ops })); // the top-bar pill and banner follow, as in System
    fire(new Event('app:settings-changed'));
    await reload();
    report('ok', T.done.released);
  }

  async function resume() {
    await call('POST', '/api/ops/pause', { component: 'worker', paused: false });
    fire(new Event('app:settings-changed'));
    await reload();
    report('ok', T.done.resumed);
  }

  async function publish() {
    const video = model.hero.video;
    const { accounts, settings, detail } = inputs;
    if (!settings?.publishing) throw new Error('Settings are not loaded');
    const { openPublish } = await importSheet();
    const { closed } = openPublish({ ...publishInput(video, { accounts, settings, detail }), requireApproval: true });
    const result = await closed;
    if (!result) return;
    const went = result.mode === 'now';
    if (went) ui = Object.freeze({ ...ui, published: { title: video.title, platforms: video.targets.map((p) => PLATFORM_NAME[p] ?? p), next: nextReview(model.snapshot.videos.filter((v) => v.id !== video.id)) } });
    await reload();
    report('ok', went ? T.done.published : T.done.scheduled);
    if (went) { const h = pageEl.querySelector('#h-next'); h?.setAttribute('tabindex', '-1'); h?.focus({ preventScroll: true }); }
  }

  const actions = {
    publish,
    release,
    resume,
    uploads: () => { say('polite', T.uploads.open); go(uploadsTarget(model.snapshot.videos)); },
    ackpub: () => { ui = Object.freeze({ ...ui, published: null }); signature = ''; show(model); },
    retry: () => refresh(),
  };

  pageEl.setAttribute('data-screen', 'today');
  bindToday(pageEl, actions, (err) => report('error', failText(err, T.done.failed)));
  await refresh();
  const off = appData.store.subscribe((next, prev) => { if (next.snapshot !== prev.snapshot) refresh(); });
  return { destroy: () => { alive = false; off(); } };
}
