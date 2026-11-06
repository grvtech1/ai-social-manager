// pp-tabs (plan 3.2): THE tab implementation of v2 (a static test counts them: exactly one). WAI-ARIA Authoring Practices "Tabs": roving
// tabindex, ← → wrap, Home and End, selection follows focus (the panels are already on the page, so showing one is instant), every tab
// controls a panel and every panel is labelled by its tab. The selected tab is mirrored in the address as ?tab= without a new history
// entry and without a route change. Behaviour reference only: Basecoat 1.1.0 tabs.js (MIT); nothing is copied.
// Built from DOM calls, never innerHTML. It has no words of its own: the label and tab names come from the caller (strings/en.js).
import { parseHash, formatHash } from '../core/route-parse.js';

let counter = 0; // makes the ids of each tab set unique

const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

/** The index the key moves to (arrows wrap), or null when the key is not one of ours. */
export function nextTabIndex(count, current, key) {
  if (count < 1) return null;
  if (key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowLeft') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

const readHashParam = (name) => parseHash(globalThis.location?.hash ?? '')?.params?.[name] ?? null;
function writeHashParam(name, value) {
  const parsed = parseHash(globalThis.location?.hash ?? '');
  if (!parsed || !globalThis.history) return;
  // replaceState fires no hashchange: the router does not redraw the page under the user's hands
  globalThis.history.replaceState(null, '', formatHash({ ...parsed, params: { ...parsed.params, [name]: value } }));
}

function fillPanel(panel, content) {
  if (content === undefined || content === null) return;
  if (typeof content === 'function') content(panel);
  else panel.append(content); // a string becomes a text node
}

/**
 * @param {object} o
 * @param {string} o.label        the tablist's accessible name
 * @param {{id: string, label: string, panel: string|Node|Function}[]} o.tabs
 * @param {string} [o.selected]   start here when the address does not say otherwise
 * @param {string|null} [o.param] query key kept in the address (default 'tab'); null = leave the address alone
 * @param {(id: string) => void} [o.onSelect]
 * @param {() => string|null} [o.readParam]          tests only: where the address is read
 * @param {(value: string) => void} [o.writeParam]   tests only: where it is written
 * @returns {{ el: Element, listEl: Element, selectedId: () => string, select: (id: string) => void }}
 */
export function createTabs({
  label, tabs, selected = null, param = 'tab', onSelect = null, readParam = null, writeParam = null, doc = globalThis.document,
}) {
  if (typeof label !== 'string' || label === '') throw new TypeError('pp-tabs needs a label for the tablist');
  if (!Array.isArray(tabs) || tabs.length === 0) throw new TypeError('pp-tabs needs at least one tab');
  const ids = tabs.map((t) => t.id);
  if (new Set(ids).size !== ids.length) throw new TypeError('pp-tabs: tab ids must be unique');
  counter += 1;
  const uid = `pp-tabs-${counter}`;
  const read = readParam ?? (() => readHashParam(param));
  const write = writeParam ?? ((value) => writeHashParam(param, value));

  const fromAddress = param ? read() : null;
  let current = [fromAddress, selected].find((id) => ids.includes(id)) ?? ids[0];

  const tabEls = tabs.map((t, i) => h(doc, 'button', {
    type: 'button', role: 'tab', id: `${uid}-t${i}`, 'aria-controls': `${uid}-p${i}`, 'data-tab': t.id, class: 'pp-tabs__tab',
  }, t.label));
  const panelEls = tabs.map((t, i) => {
    const panel = h(doc, 'div', { role: 'tabpanel', id: `${uid}-p${i}`, 'aria-labelledby': `${uid}-t${i}`, tabindex: '0', 'data-tab': t.id, class: 'pp-tabs__panel' });
    fillPanel(panel, t.panel);
    return panel;
  });
  const listEl = h(doc, 'div', { role: 'tablist', 'aria-label': label, class: 'pp-tabs__list' }, ...tabEls);
  const el = h(doc, 'div', { class: 'pp-tabs' }, listEl, ...panelEls);

  function paint() {
    tabEls.forEach((tab, i) => {
      const on = ids[i] === current;
      tab.setAttribute('aria-selected', String(on));
      tab.setAttribute('tabindex', on ? '0' : '-1');
      panelEls[i].hidden = !on;
    });
  }

  function select(id, { focus = false } = {}) {
    const i = ids.indexOf(id);
    if (i === -1) return;
    const changed = id !== current;
    current = id;
    paint();
    if (focus) {
      // preventScroll keeps the PAGE still, but the tablist scrolls sideways: bring the tab itself into view (WCAG 2.4.7 / 2.4.11);
      // "nearest" moves nothing when it is already visible
      tabEls[i].focus({ preventScroll: true });
      tabEls[i].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    if (!changed) return;
    if (param) write(id);
    onSelect?.(id);
  }

  tabEls.forEach((tab, i) => tab.addEventListener('click', () => select(ids[i])));
  listEl.addEventListener('keydown', (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return; // Alt+← is the browser's Back
    // this listener sits on the tablist only: panels are its siblings, so arrows typed in a field inside a panel never arrive here
    const to = nextTabIndex(ids.length, tabEls.indexOf(ev.target), ev.key);
    if (to === null) return;
    ev.preventDefault();
    select(ids[to], { focus: true });
  });

  paint();
  return Object.freeze({ el, listEl, selectedId: () => current, select });
}
