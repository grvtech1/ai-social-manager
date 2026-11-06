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
import { error as errorBox } from '../../ui/state.js';
import { fmt } from '../../ui/button.js';
import { STRINGS as S } from '../../strings/en.js';

const T = S.bridges;
const WHY_MAX = 200;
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

  function stopWatching() {
    watcher?.disconnect();
    watcher = null;
  }

  function watchHeadings(page) {
    stopWatching();
    if (typeof Observer !== 'function') return;
    watcher = new Observer(() => demoteHeadings(page));
    watcher.observe(page, { childList: true, subtree: true });
  }

  function state(markup) {
    const el = doc.createElement('div');
    el.className = 'pp-bridge__state';
    paint(el, markup);
    rootEl.replaceChildren(el);
  }

  function fail(err) {
    const what = fmt(T.failed, { why: String(err?.message ?? err).slice(0, WHY_MAX) });
    state(errorBox({ what, retryAction: 'retry' }));
    say('assertive', what);
  }

  async function run() {
    const mine = ++attempt;
    destroyQuietly(current);
    current = null;
    stopWatching();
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
      await spec.after?.(page);
      demoteHeadings(page);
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
