// R4-V2 P6-B1: what the Image posts list and post page share (split out of posts.route.js to keep each file short): finding a control again after the page is
// drawn again (describe, draw), the one click listener (bindClicks), the context with every real dependency replaceable in a test, the picture that does not
// load (hideBrokenPictures) and the jobs poller subscription (onJobs). No data and no words of its own besides the one sentence for a missing picture.
import { announce } from '../../core/a11y.js';
import { getJobs } from '../../core/jobs.js';
import { toast } from '../../ui/pp-toast-region.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS as S } from '../../strings/en.js';
import { loadDetail, send } from './posts.api.js';
import { loadListPage } from './posts.design-load.js';
import { askDialog } from './list.view.js';

const T = S.posts;
const PHONE = '(max-width: 47.99rem)';
const jobIsPost = (j) => String(j?.type ?? '').startsWith('imagepost.');

/** A selector that finds this control again after the page is drawn again. */
export function describe(el) {
  if (!el?.getAttribute || el === el.ownerDocument?.body) return null;
  if (el.id) return `#${el.id}`;
  const name = el.getAttribute('name');
  if (name) return `[name="${name}"][value="${el.value}"]`;
  const action = el.getAttribute('data-action');
  if (!action) return null;
  return ['data-i', 'data-tag', 'data-platform'].reduce((sel, a) => (el.hasAttribute(a) ? `${sel}[${a}="${el.getAttribute(a)}"]` : sel), `[data-action="${action}"]`);
}

export function context(pageEl, deps) {
  const doc = pageEl.ownerDocument ?? globalThis.document;
  const win = doc?.defaultView ?? globalThis;
  return {
    doc, win, say: deps.say ?? announce, note: deps.toast ?? toast, jobs: deps.jobs ?? getJobs(), appData: deps.appData ?? null,
    go: deps.go ?? ((hash) => { win.location.hash = hash; }), replaceUrl: deps.replaceUrl ?? ((hash) => win.history?.replaceState?.(null, '', hash)),
    list: deps.loadList ?? loadListPage, detail: deps.loadDetail ?? loadDetail, send: deps.send ?? send, ask: deps.askDialog ?? askDialog, sure: deps.sure ?? confirmDialog,
    copy: deps.copy ?? (async (text) => { try { await win.navigator.clipboard.writeText(text); return true; } catch { return false; } }),
    phone: deps.phone ?? (() => Boolean(win.matchMedia?.(PHONE)?.matches)), timers: deps.timers ?? globalThis,
  };
}

/** Draws `markup` into the page and keeps the focus: on the same control if it is still there, else on `fallback`. */
export function draw(pageEl, markup, fallback = null) {
  const active = pageEl.ownerDocument?.activeElement;
  const wasInside = pageEl.contains(active);
  const sel = wasInside ? describe(active) : null;
  pageEl.innerHTML = String(markup);
  if (!pageEl.ownerDocument || !wasInside) return; // a first draw (the router moves focus) or focus elsewhere: leave it alone
  const target = (sel && pageEl.querySelector(sel)) ?? (fallback && pageEl.querySelector(fallback));
  target?.focus({ preventScroll: true });
}

/**
 * A picture that does not load (a file the app no longer has) must not show the browser's broken-image icon. The CSP forbids an onerror attribute, so
 * one capture listener (error events do not bubble) takes the picture out and marks its box; the big slide says so in words.
 */
export function hideBrokenPictures(pageEl) {
  pageEl.addEventListener('error', (ev) => {
    const img = ev.target;
    if (img?.tagName !== 'IMG') return;
    const box = img.closest?.('.pp-stack, .pp-pthumb, .pp-pbig');
    img.remove();
    box?.setAttribute('data-missing', '');
    if (box?.classList?.contains('pp-pbig')) {
      const note = pageEl.ownerDocument.createElement('p');
      note.className = 'small pp-muted';
      note.textContent = T.detail.noImage;
      box.append(note);
    }
  }, true);
}

/** One action at a time: a second press while one runs is ignored. A failing action is handed to `onError`. */
export function bindClicks(pageEl, actions, onError) {
  let busy = false;
  pageEl.addEventListener('click', async (ev) => {
    const el = ev.target?.closest?.('[data-action]');
    const run = el && actions[el.getAttribute('data-action')];
    if (!run || el.getAttribute('aria-disabled') === 'true') return;
    if (el.tagName === 'A') return;
    ev.preventDefault();
    if (busy) return;
    busy = true;
    el.setAttribute('aria-busy', 'true');
    try { await run(el); } catch (err) { if (err?.name !== 'AbortError') onError(err); } finally { busy = false; el.removeAttribute('aria-busy'); }
  });
}

export function onJobs(ctx, refresh) {
  return ctx.jobs.subscribe((ev) => {
    if (ev.type === 'change' && [...(ev.started ?? []), ...(ev.finished ?? [])].some(jobIsPost)) return refresh();
    return undefined;
  });
}
