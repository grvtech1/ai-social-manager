// R4-V2 P6-BRIDGES: mounts a v1 page (public/js/views/*.js) inside a v2 page, until that part is rebuilt ("More tools").
// A v1 view is render(el, rest, params) -> optional { destroy }; it paints into the element it is given and looks nothing up on the
// document, so it is given an element of its own inside the host. The same shape the Stats page uses for Learning and Check-ins, in one place.
//   mountLegacyView(hostEl, { name, load, rest?, params?, after? }, { say?, paint? }) -> { ready, destroy }
//   load()  -> Promise of the v1 module;  after(page) runs once the view has drawn (it may throw: that is shown as the plain error).
// Failure is a plain sentence with Try again (never a stack). destroy() closes the v1 page, also while it is still loading; a page that
// settles after destroy, or an older attempt after Try again, is closed and never painted. `ready` never rejects.
// A page has one h1 and it belongs to the v2 page header: every h1 of the embedded v1 view becomes an h2, once it has drawn and again whenever it
// repaints (a MutationObserver on the view's element, stopped on destroy and when the view is replaced).
import { html } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { error as errorBox, empty } from '../../ui/state.js';
import { STRINGS as S } from '../../strings/en.js';
import { failText } from '../../core/request.js';

const T = S.bridges;
// The bridges' own refusals are already plain sentences; any other error text is technical and goes to the console only.
const OWN_SENTENCES = new Set([T.badView, T.badPost, T.badVideo, T.noAssets]);
const RETRY = '.pp-bridge__state [data-action="retry"]';

const defaultPaint = (el, markup) => { el.innerHTML = String(markup); };

function destroyQuietly(page) {
  try {
    page?.destroy?.();
  } catch (err) {
    console.error('A page did not close cleanly', err);
  }
}

/** Turns every h1 inside `root` into an h2: the same attributes, the same child nodes, the same place. Returns how many it changed. */
export function demoteHeadings(root) {
  const doc = root.ownerDocument;
  let changed = 0;
  for (const h1 of Array.from(root.querySelectorAll('h1'))) {
    const h2 = doc.createElement('h2');
    for (const name of h1.getAttributeNames()) h2.setAttribute(name, h1.getAttribute(name));
    h2.append(...Array.from(h1.childNodes));
    h1.replaceWith(h2);
    changed += 1;
  }
  return changed;
}

// A folder of this PC ("C:\Users\Gaurav\...\exports", "D:/exports/week", "\\PC\share\x") is no use to him on a page and carries his user name into every screenshot.
// A drive letter must stand alone and be followed by a back slash or a single slash, so "https://", "19:00" and "a: b" are never touched.
const LOCAL_PATH = /(?<![A-Za-z0-9])[A-Za-z]:(?:\\|\/(?!\/))[^\s<>"'|?*]*|\\\\[\w$.-]+\\[^\s<>"'|?*]*/g;
const PATH_START = /^\s*(?:[A-Za-z]:(?:\\|\/(?!\/))|\\\\[\w$.-]+\\)/;
const KEEP_AS_TYPED = new Set(['textarea', 'input', 'script', 'style']);

/**
 * Cuts the folders of this PC out of the text under `root` (what the older pages print about where a bundle or an export went). A <code> that held only a folder goes
 * with the dot ("·") that led to it. What he typed in a box stays. Returns how many text nodes it changed; a second pass finds nothing.
 */
export function scrubLocalPaths(root) {
  let changed = 0;
  const visit = (node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 1) {
        if (!KEEP_AS_TYPED.has(String(child.localName).toLowerCase())) visit(child);
      } else if (child.nodeType === 3 && new RegExp(LOCAL_PATH.source).test(child.data)) {
        const rest = child.data.replace(LOCAL_PATH, '').replace(/ {2,}/g, ' ');
        changed += 1;
        const holder = child.parentNode;
        // a <code> that starts with a folder is all folder (its name may hold spaces: "Documents\ai social manager"), so the whole element goes
        if (holder?.nodeType === 1 && holder.localName === 'code' && holder.parentNode && (!rest.trim() || PATH_START.test(child.data))) {
          const siblings = Array.from(holder.parentNode.childNodes);
          const before = siblings[siblings.indexOf(holder) - 1];
          if (before?.nodeType === 3) before.data = before.data.replace(/\s*\u00b7\s*$/, ' ');
          holder.remove();
        } else {
          child.data = rest;
        }
      }
    }
  };
  visit(root);
  return changed;
}

/** A loader that always fails with `message` (an unknown view or a bad id): the same plain error, nothing imported. */
export const refuse = (message) => async () => { throw new Error(message); };

/** The loader for v1 file `file`: the test's deps.load(file) when given, otherwise the bridge's own import. */
export const loaderFor = (imports, file, deps) => (deps.load ? () => deps.load(file) : imports[file]);

export function mountLegacyView(hostEl, spec, deps = {}) {
  const doc = hostEl.ownerDocument;
  const say = deps.say ?? announce;
  const paint = deps.paint ?? defaultPaint;
  const Observer = 'Observer' in deps ? deps.Observer : globalThis.MutationObserver;
  const rootEl = doc.createElement('div');
  rootEl.className = `pp-bridge pp-bridge--${spec.name}`;
  rootEl.setAttribute('data-bridge', spec.name);
  hostEl.replaceChildren(rootEl);

  let alive = true;
  let attempt = 0;
  let current = null; // what the v1 view returned from render()
  let watcher = null; // the observer that keeps the embedded view free of h1
  let settled = false; // the older view has finished drawing: only then can a blank page be called empty
  let emptyEl = null; // the note under a page that drew nothing

  function stopWatching() {
    watcher?.disconnect();
    watcher = null;
  }

  const drewNothing = (page) => page.children.length === 0 && String(page.textContent ?? '').trim() === '';

  /** An older view that drew nothing gets a plain note with Try again; if it draws later the note goes. */
  function syncEmpty(page) {
    if (!settled) return;
    if (!drewNothing(page)) { emptyEl?.remove(); emptyEl = null; return; }
    if (emptyEl) return;
    emptyEl = doc.createElement('div');
    emptyEl.className = 'pp-bridge__state';
    paint(emptyEl, empty({ title: T.empty.title, body: T.empty.body, action: { label: T.empty.action, action: 'retry' } }));
    rootEl.append(emptyEl);
  }

  function watchHeadings(page) {
    stopWatching();
    if (typeof Observer !== 'function') return;
    watcher = new Observer(() => { demoteHeadings(page); scrubLocalPaths(page); syncEmpty(page); });
    watcher.observe(page, { childList: true, subtree: true });
  }

  function state(markup) {
    const el = doc.createElement('div');
    el.className = 'pp-bridge__state';
    paint(el, markup);
    rootEl.replaceChildren(el);
  }

  function fail(err) {
    console.error('A More tools page did not load', err);
    const what = failText(err, OWN_SENTENCES.has(err?.message) ? err.message : T.failed);
    state(errorBox({ what, retryAction: 'retry' }));
    say('assertive', what);
  }

  async function run() {
    const mine = ++attempt;
    destroyQuietly(current);
    current = null;
    stopWatching();
    settled = false;
    emptyEl = null;
    state(html`<p class="pp-bridge__note">${T.loading}</p>`);
    try {
      const mod = await spec.load();
      if (!alive || mine !== attempt) return;
      const page = doc.createElement('div');
      page.className = 'pp-bridge__page';
      rootEl.replaceChildren(page);
      watchHeadings(page);
      const out = (await mod.render(page, spec.rest ?? [], spec.params ?? {})) ?? null;
      if (!alive || mine !== attempt) {
        destroyQuietly(out);
        return;
      }
      current = out;
      demoteHeadings(page);
      scrubLocalPaths(page);
      await spec.after?.(page);
      demoteHeadings(page);
      scrubLocalPaths(page);
      settled = true;
      syncEmpty(page);
    } catch (err) {
      if (alive && mine === attempt) {
        stopWatching();
        fail(err);
      }
    }
  }

  const onClick = (ev) => { if (ev.target?.closest?.(RETRY)) run(); };
  rootEl.addEventListener('click', onClick);

  return {
    ready: run(),
    destroy() {
      if (!alive) return;
      alive = false;
      attempt += 1;
      rootEl.removeEventListener('click', onClick);
      stopWatching();
      destroyQuietly(current);
      current = null;
      rootEl.remove();
    },
  };
}
