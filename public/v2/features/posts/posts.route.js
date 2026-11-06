// R4-V2 P6-B1: the Image posts route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document. #/posts is the list (?state=review|approved|published|failed), #/posts/<id> the
// carousel editor. Data and rules: posts.api.js; markup: list.view.js and detail.view.js. One delegated click, input and key listener per page.
//
// The ONE line the merge captain adds to ROUTES in public/v2/core/routes.js (it replaces the legacy `posts` row):
//   { key: 'posts', nav: 'posts', title: S.titles.posts, match: named('posts'), kind: 'v2', load: () => import('../features/posts/posts.route.js') },
// and the one line in public/v2/css/v2.css (after the components imports):
//   @import url('./features/posts.css') layer(features);
import { announce } from '../../core/a11y.js';
import { getAppData } from '../../core/store.js';
import { getJobs } from '../../core/jobs.js';
import { isTyping } from '../../core/keys.js';
import { appCountsDetail } from '../../shared/status-model.js';
import { toast } from '../../ui/pp-toast-region.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { counterAnnouncement } from '../../ui/field.js';
import { fmt, plural } from '../../ui/button.js';
import { html } from '../../core/dom.js';
import { field } from '../../ui/field.js';
import { STRINGS as S } from '../../strings/en.js';
import {
  LIMITS, unsavedChanges, buildList, buildDetail, parseFilter, moveSelection, postsNeedYou, applyDrafts, removeSlide, addTag, removeTag, captionCounts, loadList, loadDetail, send, whyText,
} from './posts.api.js';
import { listHtml, errorHtml as listError, askDialog, makeFormHtml } from './list.view.js';
import { detailHtml, errorHtml as detailError } from './detail.view.js';

const T = S.posts;
const POLL_MS = 6_000;
const PHONE = '(max-width: 47.99rem)';
const PHONE_PAGE = 6; // posts shown at first on a phone, and added by each Show more
const jobIsPost = (j) => String(j?.type ?? '').startsWith('imagepost.');

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'posts', nav: 'posts', title: S.titles.posts, match: (p) => p.name === 'posts', kind: 'v2', load: () => import('./posts.route.js') });

// ---------- shared by both pages ----------
/** A selector that finds this control again after the page is drawn again. */
function describe(el) {
  if (!el?.getAttribute || el === el.ownerDocument?.body) return null;
  if (el.id) return `#${el.id}`;
  const name = el.getAttribute('name');
  if (name) return `[name="${name}"][value="${el.value}"]`;
  const action = el.getAttribute('data-action');
  if (!action) return null;
  return ['data-i', 'data-tag', 'data-platform'].reduce((sel, a) => (el.hasAttribute(a) ? `${sel}[${a}="${el.getAttribute(a)}"]` : sel), `[data-action="${action}"]`);
}

function context(pageEl, deps) {
  const doc = pageEl.ownerDocument ?? globalThis.document;
  const win = doc?.defaultView ?? globalThis;
  return {
    doc, win, say: deps.say ?? announce, note: deps.toast ?? toast, jobs: deps.jobs ?? getJobs(), appData: deps.appData ?? null,
    go: deps.go ?? ((hash) => { win.location.hash = hash; }), replaceUrl: deps.replaceUrl ?? ((hash) => win.history?.replaceState?.(null, '', hash)),
    list: deps.loadList ?? loadList, detail: deps.loadDetail ?? loadDetail, send: deps.send ?? send, ask: deps.askDialog ?? askDialog, sure: deps.sure ?? confirmDialog,
    copy: deps.copy ?? (async (text) => { try { await win.navigator.clipboard.writeText(text); return true; } catch { return false; } }),
    phone: deps.phone ?? (() => Boolean(win.matchMedia?.(PHONE)?.matches)), timers: deps.timers ?? globalThis,
  };
}

/** Draws `markup` into the page and keeps the focus: on the same control if it is still there, else on `fallback`. */
function draw(pageEl, markup, fallback = null) {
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
function hideBrokenPictures(pageEl) {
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
function bindClicks(pageEl, actions, onError) {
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

function onJobs(ctx, refresh) {
  return ctx.jobs.subscribe((ev) => {
    if (ev.type === 'change' && [...(ev.started ?? []), ...(ev.finished ?? [])].some(jobIsPost)) return refresh();
    return undefined;
  });
}

// ---------- the list ----------
async function listPage(ctx, pageEl, params) {
  let alive = true;
  let filter = parseFilter(params.state);
  let data = { rows: [], options: null };
  let error = null;
  let timer = null;
  let inflight = null;
  let model = buildList([], { filter });
  let shown = ctx.phone() ? PHONE_PAGE : Infinity;

  const paint = () => {
    model = buildList(data.rows, { filter, limit: shown });
    draw(pageEl, listHtml(model, { error }), '.pp-pbar .btn, .pp-pempty .btn');
  };
  const badge = () => {
    const { snapshot: snap, badges } = (ctx.appData ?? getAppData()).store.get();
    if (snap) ctx.win.dispatchEvent(new ctx.win.CustomEvent('app:counts', { detail: appCountsDetail(snap, { ...badges, posts: postsNeedYou(data.rows) }) })); // wave 2: the stored Inbox number stays
  };
  const schedule = () => {
    ctx.timers.clearTimeout(timer);
    if (alive && data.rows.some((r) => r.state === 'generating')) timer = ctx.timers.setTimeout(refresh, POLL_MS);
  };
  function refresh() {
    inflight ??= (async () => {
      try {
        data = await ctx.list();
        error = null;
        if (alive) { paint(); try { badge(); } catch { /* the shell badge is optional */ } schedule(); }
      } catch (err) {
        if (!alive || err?.name === 'AbortError') return;
        error = T.list.loadFailed;
        if (data.rows.length) paint(); else pageEl.innerHTML = String(listError(T.list.loadFailed));
        ctx.say('assertive', T.list.loadFailed);
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }

  async function make() {
    const values = await ctx.ask({
      title: T.make.title, bodyHtml: makeFormHtml(), confirmLabel: T.make.submit, cancelLabel: T.make.cancel, doc: ctx.doc,
      read: (el) => ({ kind: el.querySelector('input[name="kind"]:checked')?.value ?? 'news', instructions: el.querySelector('[data-form="note"]')?.value.trim() || null }),
    });
    if (!values) return;
    try {
      const made = await ctx.send('create', '', values);
      ctx.note(T.make.started);
      ctx.go(`#/posts/${encodeURIComponent(made.post.id)}`);
    } catch (err) {
      error = fmt(T.make.failed, { why: whyText(err) });
      paint();
      ctx.say('assertive', error);
    }
  }

  /** Show more: 6 more posts; focus goes to the first new one, and the count is said. */
  const showMore = () => {
    const before = model.cards.length;
    shown = before + PHONE_PAGE;
    paint();
    pageEl.querySelectorAll('.pp-pcard-link')[before]?.focus({ preventScroll: false });
    ctx.say('polite', plural(Math.min(PHONE_PAGE, model.total - before), T.list.moreShown));
  };
  bindClicks(pageEl, { make, retry: refresh, 'show-more': showMore }, (err) => { error = whyText(err); paint(); ctx.say('assertive', error); });
  pageEl.addEventListener('change', (ev) => {
    if (ev.target?.name !== 'pfilter') return;
    filter = parseFilter(ev.target.value);
    shown = ctx.phone() ? PHONE_PAGE : Infinity;
    ctx.replaceUrl(filter === 'all' ? '#/posts' : `#/posts?state=${filter}`);
    paint();
    ctx.say('polite', model.cards.length ? plural(model.cards.length, T.list.shown) : T.list.noneShown);
  });
  // J / K move between the posts (Enter opens the one in focus). Not while typing, in a dialog, or when single-key shortcuts are off.
  const onKey = (ev) => {
    const key = String(ev.key).toLowerCase();
    if (!alive || (key !== 'j' && key !== 'k') || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || isTyping(ev.target)) return;
    if (ctx.doc.documentElement.dataset.singleKeys === 'off' || ctx.doc.querySelector('dialog[open], [data-keys="off"]')) return;
    const links = [...pageEl.querySelectorAll('.pp-pcard-link')];
    if (!links.length) return;
    const at = links.findIndex((l) => l === ctx.doc.activeElement);
    const next = moveSelection(at, key, links.length);
    ev.preventDefault();
    links[next]?.focus({ preventScroll: false });
  };
  ctx.doc.addEventListener('keydown', onKey);

  hideBrokenPictures(pageEl);
  pageEl.setAttribute('data-screen', 'posts');
  const off = onJobs(ctx, refresh);
  await refresh();
  return { destroy: () => { alive = false; ctx.timers.clearTimeout(timer); ctx.doc.removeEventListener('keydown', onKey); off(); } };
}

// ---------- one post ----------
async function detailPage(ctx, pageEl, id) {
  let alive = true;
  let post = null;
  let model = null;
  let timer = null;
  let inflight = null;
  let ui = Object.freeze({ selected: 0, drafts: {}, caption: null, sections: {}, tagError: null, error: null });
  const patch = (next) => { ui = Object.freeze({ ...ui, ...next }); };
  const slidesNow = () => post.spec?.slides ?? [];
  const tagsNow = () => ui.caption?.tags ?? model.caption.tags;
  const captionNow = () => ui.caption?.text ?? model.caption.text;

  const paint = (fallback = null) => draw(pageEl, detailHtml(model, { ...ui, open: !ctx.phone() }), fallback);
  const schedule = () => {
    ctx.timers.clearTimeout(timer);
    if (alive && (model.state === 'publishing' || (model.state === 'generating' && model.busy))) timer = ctx.timers.setTimeout(() => reload(), POLL_MS);
  };
  async function load() {
    const got = await ctx.detail(id);
    post = got.post;
    model = buildDetail(post, { options: got.options });
    patch({ selected: Math.min(ui.selected, Math.max(0, model.slides.length - 1)) });
  }
  function reload({ focusPrimary = false } = {}) {
    inflight ??= (async () => {
      try {
        await load();
        if (ui.error === T.detail.loadFailed) patch({ error: null });
        if (alive) { paint(focusPrimary ? '.statusbox .btn-neo' : '.pp-pdetail h1'); schedule(); }
      } catch (err) {
        if (!alive || err?.name === 'AbortError') return;
        if (model) { patch({ error: T.detail.loadFailed }); paint(); } else pageEl.innerHTML = String(detailError(T.detail.loadFailed));
        ctx.say('assertive', T.detail.loadFailed);
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }
  const fail = (err) => { patch({ error: fmt(T.actions.failed, { why: whyText(err) }) }); paint('#pp-perr'); ctx.say('assertive', ui.error); };
  /** A write: clear the old error, send, tell him, read the post again. */
  const write = (name, body, said, { after, ...opts } = {}) => async () => {
    patch({ error: null });
    await ctx.send(name, id, body);
    after?.();
    ctx.note(said);
    await reload(opts);
  };
  /**
   * Approve and publish act on what the SERVER holds. With text typed but not saved the screen would show new words while the old ones are approved
   * and posted, so these actions refuse (the buttons are also switched off with the reason on the page) until he saves.
   */
  const saved = (run) => async (el) => {
    if (unsavedChanges(model, ui).count) {
      patch({ error: T.actions.unsaved });
      paint('#pp-perr');
      ctx.say('assertive', T.actions.unsaved);
      return;
    }
    await run(el);
  };
  const select = (i, { focusThumb = false } = {}) => {
    const at = Math.min(Math.max(0, i), model.slides.length - 1);
    patch({ selected: at });
    paint();
    if (focusThumb) pageEl.querySelector(`.pp-pthumb[data-i="${at}"]`)?.focus({ preventScroll: true });
    ctx.say('polite', model.slides[at].label);
  };
  const fresh = async (body) => {
    const made = await ctx.send('rewrite', id, body);
    ctx.note(T.look.rewriting);
    ctx.go(`#/posts/${encodeURIComponent(made.post.id)}`);
  };
  const dialogField = (fieldId, label, max) => field({ id: fieldId, label, type: 'text', max, attrs: { 'data-form': 'note' } });
  const note = (el) => el.querySelector('[data-form="note"]')?.value.trim() || null;

  const actions = {
    retry: () => reload(),
    pslide: (el) => select(Number(el.getAttribute('data-i'))),
    pprev: () => select(ui.selected - 1),
    pnext: () => select(ui.selected + 1),
    approve: saved(write('approve', undefined, T.actions.approved, { focusPrimary: true })),
    publish: saved(write('publish', undefined, T.actions.publishStarted, { focusPrimary: true })),
    'publish-facebook': saved(write('publishFacebook', undefined, T.actions.facebookStarted)),
    rewrite: () => fresh({}),
    'look-apply': async () => {
      const template = pageEl.querySelector('input[name="ptpl"]:checked')?.value ?? 'auto';
      const instructions = await ctx.ask({ title: T.look.dialogTitle, bodyHtml: html`${dialogField('pm-ins', T.look.instructions, 500)}`, confirmLabel: T.make.submit, cancelLabel: T.make.cancel, read: note, doc: ctx.doc });
      if (instructions === null) return;
      await fresh({ instructions: instructions || null, template });
    },
    reject: async () => {
      const reason = await ctx.ask({ title: T.actions.rejectTitle, bodyHtml: html`<p>${T.actions.rejectBody}</p>${dialogField('pm-reason', T.actions.rejectReason, 300)}`, confirmLabel: T.actions.reject, cancelLabel: T.make.cancel, read: note, danger: true, doc: ctx.doc });
      if (reason === null) return;
      await write('reject', { reason: reason || null }, T.actions.rejected)();
    },
    'slide-save': async () => {
      if (!Object.keys(ui.drafts).length) { ctx.note(T.slide.noChange); return; }
      await write('slides', { slides: applyDrafts(slidesNow(), ui.drafts) }, T.slide.saved, { after: () => patch({ drafts: {} }) })();
    },
    'slide-remove': async () => {
      const i = ui.selected;
      const yes = await ctx.sure({ title: fmt(T.slide.removeTitle, { i: i + 1 }), body: T.slide.removeBody, confirmLabel: T.slide.remove, cancelLabel: T.slide.cancel, danger: true, doc: ctx.doc });
      if (!yes) return;
      const slides = removeSlide(applyDrafts(slidesNow(), ui.drafts), i);
      await write('slides', { slides }, T.slide.removed, { after: () => patch({ drafts: {}, selected: Math.max(0, i - 1) }) })();
    },
    'caption-save': async () => {
      await write('caption', { caption: captionNow(), hashtags: tagsNow() }, T.caption.saved, { after: () => patch({ caption: null }) })();
    },
    copy: async () => {
      const text = [captionNow(), tagsNow().join(' ')].filter(Boolean).join('\n\n');
      if (await ctx.copy(text)) ctx.note(T.caption.copied);
      else { patch({ error: T.caption.copyFailed }); paint('#pp-perr'); ctx.say('assertive', T.caption.copyFailed); }
    },
    'tag-add': () => {
      const input = pageEl.querySelector('#pp-tag');
      const added = addTag(tagsNow(), input?.value);
      patch({ caption: { text: captionNow(), tags: added.tags }, tagError: added.error ?? null });
      paint(added.error ? '#pp-tag' : '#pp-tag, [data-action="tag-add"]');
      if (added.error) ctx.say('assertive', added.error);
    },
    'tag-remove': (el) => {
      patch({ caption: { text: captionNow(), tags: removeTag(tagsNow(), el.getAttribute('data-tag')) }, tagError: null });
      paint('#pp-tag, #pp-cap');
    },
    'mark-posted': async (el) => {
      const platform = el.getAttribute('data-platform');
      const url = pageEl.querySelector(`[data-mark-url="${platform}"]`)?.value.trim() || null;
      const name = { instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' }[platform];
      await write('posted', { platform, url }, fmt(T.where.marked, { name }))();
    },
  };
  // the hook button carries the index of the hook in data-i
  actions.hook = async (el) => {
    const hook = model.hooks[Number(el.getAttribute('data-i'))];
    if (hook) await write('hook', { hook }, T.slide.hookUsed)();
  };

  bindClicks(pageEl, actions, fail);
  pageEl.addEventListener('input', (ev) => {
    const el = ev.target;
    const key = el?.getAttribute?.('data-slide-field');
    if (key) {
      patch({ drafts: { ...ui.drafts, [ui.selected]: { ...(ui.drafts[ui.selected] ?? {}), [key]: el.value } } });
      const all = [...pageEl.querySelectorAll('[data-slide-field]')].map((f) => f.value).join(' ');
      const n = all.replace(/[*|]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
      const out = pageEl.querySelector('[data-n="words"]');
      if (out) { out.textContent = String(n); }
    } else if (el?.hasAttribute?.('data-caption')) {
      patch({ caption: { text: el.value, tags: tagsNow() } });
      const k = captionCounts({ caption: el.value, hashtags: tagsNow() });
      pageEl.querySelector('[data-n="cap"]')?.replaceChildren(String(k.chars));
      pageEl.querySelector('[data-n="ig"]')?.replaceChildren(String(k.withTags));
      const said = counterAnnouncement(k.chars, LIMITS.captionMax);
      if (said && said !== el.dataset.said) ctx.say('polite', said);
      el.dataset.said = said ?? '';
    }
  });
  pageEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target?.id === 'pp-tag') { ev.preventDefault(); actions['tag-add'](); return; }
    const strip = ev.target?.closest?.('.pp-pstrip');
    const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
    if (!strip || (!delta && ev.key !== 'Home' && ev.key !== 'End') || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    select(ev.key === 'Home' ? 0 : ev.key === 'End' ? model.slides.length - 1 : ui.selected + delta, { focusThumb: true });
  });
  pageEl.addEventListener('toggle', (ev) => {
    const d = ev.target;
    if (d?.matches?.('details.pp-psec') && d.id.startsWith('pp-sec-')) patch({ sections: { ...ui.sections, [d.id.slice('pp-sec-'.length)]: d.open } });
  }, true);

  hideBrokenPictures(pageEl);
  pageEl.setAttribute('data-screen', 'post');
  const off = onJobs(ctx, () => reload());
  await reload();
  return { destroy: () => { alive = false; ctx.timers.clearTimeout(timer); off(); } };
}

/** deps (tests): say, toast, jobs, appData, go, replaceUrl, loadList, loadDetail, send, askDialog, sure, copy, phone, timers. */
export async function render(pageEl, rest, params, deps = {}) {
  const ctx = context(pageEl, deps);
  return rest[0] ? detailPage(ctx, pageEl, rest[0]) : listPage(ctx, pageEl, params ?? {});
}
