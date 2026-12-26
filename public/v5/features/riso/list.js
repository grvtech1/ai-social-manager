// #/riso: the reels, each with where it stands. #/riso/video/<video id>: the way in from a video (its reel, or the button that starts one).
// Browser only. Opening either page only reads.
import { html } from '../../core/html.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { RISO as R } from '../../strings/en.riso-desk.js';
import { fmt } from '../../strings/en.js';
import { nextStep } from './step.model.js';
import { plainError } from './riso.data.js';

const SHOWN = 30; // reels whose next step is read for the list

const head = (title, intro = '') => html`<div class="rd-title"><h1>${title}</h1>${intro ? html`<p class="rd-kind">${intro}</p>` : ''}</div>`;
const failed = (text) => html`<div class="rd-slip bad" role="alert"><p>${text}</p><button type="button" class="btn sm" data-act="retry">${R.retry}</button></div>`;
const href = (id) => `#/riso/${encodeURIComponent(id)}`;

export function listView(rows, addable, { laptop, error = null }) {
  return html`${head(R.listTitle, R.intro)}${error ? html`<div class="rd-slip bad" role="alert"><p>${error}</p></div>` : ''}
${laptop ? '' : html`<div class="rd-slip" role="note"><p>${R.phone}</p></div>`}
<div class="rd-sheet-wrap">${rows.length ? html`<ul class="rd-reels">${rows.map((r) => html`<li><a href="${href(r.id)}"><b>${r.title}</b><span class="rd-where${r.sent ? ' sent' : ''}">${r.where}</span></a></li>`)}</ul>`
    : html`<div class="rd-empty"><p>${R.listEmpty}</p><a class="btn" href="#/videos">${R.listPick}</a></div>`}
${addable.length && laptop ? html`<details class="rd-fold"><summary>${R.listFolders}</summary><ul class="rd-add">${addable.map((a) => html`<li><span>${a.manifest.title}</span><button type="button" class="btn sm" data-act="add" data-reel="${a.reel_rel}" data-focus="add-${a.reel_rel}" aria-label="${fmt(R.listAddSay, { title: a.manifest.title })}">${R.listAdd}</button></li>`)}</ul></details>` : ''}</div>`;
}

/** One line a reel: where it stands, in the words of its next step. */
async function rowsOf(calls, episodes) {
  const jobs = await calls.jobs().catch(() => []);
  return Promise.all(episodes.slice(0, SHOWN).map(async (e) => {
    const detail = await calls.episode(e.id).catch(() => null);
    const next = detail ? nextStep(detail, jobs) : null;
    const sent = next?.kind === 'done';
    return { id: e.id, title: e.title, sent, where: sent ? R.listSent : next ? fmt(R.listNext, { step: R.rows[next.key] }) : R.errorLoad };
  }));
}

export async function mountList(view, { calls, laptop }) {
  const stop = new AbortController();
  let gone = false;
  const at = window.location.hash;
  // He may move on while this page still loads, before the router can stop it: then it writes and redirects nothing.
  const here = () => !gone && window.location.hash === at;
  async function load(error = null) {
    try {
      const { episodes, addable } = await calls.list();
      const rows = await rowsOf(calls, [...episodes].reverse());
      if (here()) view.innerHTML = String(html`<div class="wrap rd-page">${listView(rows, addable, { laptop, error })}</div>`);
    } catch (err) {
      if (here()) view.innerHTML = String(html`<div class="wrap rd-page">${head(R.listTitle)}${failed(`${R.errorList} ${plainError(err)}`)}</div>`);
    }
    view.removeAttribute('aria-busy');
  }
  view.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act === 'retry') { load(); return; }
    if (el.dataset.act !== 'add') return;
    el.disabled = true;
    try {
      const { episode } = await calls.add(el.dataset.reel);
      if (here()) window.location.hash = href(episode.id);
    } catch (err) {
      if (here()) load(plainError(err));
    }
  }, { signal: stop.signal });
  view.innerHTML = String(html`<div class="wrap rd-page">${head(R.listTitle)}<p class="muted" role="status">${R.loadingList}</p></div>`);
  await load();
  return () => { gone = true; stop.abort(); };
}

/** The newest reel of a video, or null. */
export const reelOfVideo = (episodes, contentId) => [...episodes].filter((e) => e.videoId === contentId)
  .sort((a, b) => (b.number ?? 0) - (a.number ?? 0))[0] ?? null;

export function startView({ title, lines, old, laptop, busy, error }) {
  return html`${head(title, R.title)}${error ? html`<div class="rd-slip bad" role="alert"><p>${error}</p></div>` : ''}
${laptop ? '' : html`<div class="rd-slip" role="note"><p>${R.phone}</p></div>`}
<div class="rd-sheet-wrap"><div class="rd-start"><p class="rd-small">${fmt(R.start.lines, { n: lines })}</p><p class="rd-say">${R.start.text}</p>
<div class="rd-acts">${laptop ? html`<button type="button" class="btn y" data-act="start" data-focus="main"${busy ? html` disabled aria-busy="true"` : ''}>${R.start.button}</button>` : ''}
${old ? html`<a class="btn" href="${href(old)}">${R.start.old}</a>` : ''}</div></div></div>`;
}

export async function mountStart(view, { contentId, calls, laptop }) {
  const stop = new AbortController();
  let gone = false;
  const at = window.location.hash;
  // He may move on while this page still loads, before the router can stop it: then it writes and redirects nothing.
  const here = () => !gone && window.location.hash === at;
  let shown = null;
  const draw = (patch) => {
    shown = { ...shown, ...patch };
    if (here()) view.innerHTML = String(html`<div class="wrap rd-page"><p class="rd-back"><a class="back" href="#/script/${encodeURIComponent(contentId)}">${R.backToVideo}</a></p>${startView(shown)}</div>`);
  };
  async function load() {
    try {
      const { episodes } = await calls.list();
      const reel = reelOfVideo(episodes, contentId);
      const detail = reel ? await calls.episode(reel.id) : null;
      if (!here()) return;
      // The reel of this very script opens at once; an older script's reel stays, and a new one is offered.
      if (reel && detail.video?.refusal?.code !== 'riso_script_changed') { window.location.replace(href(reel.id)); return; }
      const video = await calls.video(contentId);
      draw({ title: video.item.title, lines: (video.version?.package?.scenes ?? []).filter((s) => String(s.narration ?? '').trim()).length, old: reel?.id ?? null, laptop, busy: false, error: null });
    } catch (err) {
      if (here()) view.innerHTML = String(html`<div class="wrap rd-page">${head(R.title)}${failed(`${R.start.errorLoad} ${plainError(err)}`)}</div>`);
    }
    view.removeAttribute('aria-busy');
  }
  view.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act === 'retry') { load(); return; }
    if (el.dataset.act !== 'start' || shown.busy) return;
    draw({ busy: true, error: null });
    try {
      const { episodeId } = await calls.redraw(contentId);
      if (here()) window.location.hash = href(episodeId);
    } catch (err) {
      draw({ busy: false, error: plainError(err) });
      focusInPlace(view.querySelector('[data-focus="main"]'));
    }
  }, { signal: stop.signal });
  view.innerHTML = String(html`<div class="wrap rd-page">${head(R.title)}<p class="muted" role="status">${R.loading}</p></div>`);
  await load();
  return () => { gone = true; stop.abort(); };
}
