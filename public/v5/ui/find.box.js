// App v5: the top bar's box as a combobox. Typing opens a list of at most 8 lines and moves nothing; Up and Down choose, Enter or a
// press opens, Escape closes (a second Escape empties the box). On My videos the box also goes on filtering that page, so nothing is
// chosen there until he moves to a line. The rules are in core/find.model.js, the markup in find.view.js, the reads in find.sources.js.
import { parseHash } from '../../v2/core/route-parse.js';
import { findLines, isKeysWord } from '../core/find.model.js';
import { ROUTES } from '../core/routes.js';
import { screenName } from '../core/page-title.js';
import { linesView, keysView, noteText, saidText, optionId } from './find.view.js';
import { onPictureError } from './video-picture.js';
import { createFindSources } from './find.sources.js';
import { FIND as T } from '../strings/en.find-all.js';
import { fmt } from '../strings/en.js';

const SAY_AFTER_MS = 600;

/**
 * el = the top bar, with the box (#search) in it. go(href) goes where a picked line leads; picked(line) is told first, so the app
 * can empty the box. Returns { close() }.
 */
export function mountFindBox(el, { go, picked = () => {}, brief = () => {}, sources = createFindSources, doc = globalThis.document, win = globalThis.window, timers = globalThis }) {
  const box = el.querySelector('#search');
  const pop = doc.createElement('div');
  pop.className = 'find-pop';
  pop.hidden = true;
  pop.innerHTML = `<div class="find-keys" id="find-keys" hidden></div><ul class="find-list" id="find-list" role="listbox" aria-label="${T.list}"></ul><p class="find-note" id="find-note"></p><a class="btn find-on" href="#/videos" hidden></a><button type="button" class="btn sm find-close">${T.close}</button>`;
  const said = doc.createElement('p');
  said.className = 'sr';
  said.setAttribute('role', 'status');
  said.setAttribute('aria-live', 'polite');
  el.append(pop, said);
  const [keysEl, list, note] = ['#find-keys', '#find-list', '#find-note'].map((s) => pop.querySelector(s));
  const on = pop.querySelector('.find-on');
  for (const [name, value] of [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-controls', 'find-list'], ['aria-expanded', 'false']]) box.setAttribute(name, value);

  let lines = [];
  let chosen = null; // the address of the line he moved to; null = he has not moved
  let active = -1;
  let sayTimer = null;
  const open = () => !pop.hidden;
  const read = sources({ changed: () => { if (open()) paint(); } });

  const onVideos = () => parseHash(win.location.hash)?.name === 'videos';

  function mark() {
    for (const [i, row] of [...list.children].entries()) row.setAttribute('aria-selected', String(i === active));
    if (active >= 0) box.setAttribute('aria-activedescendant', optionId(active));
    else box.removeAttribute('aria-activedescendant');
    list.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }

  function paint() {
    const query = box.value;
    if (!query.trim()) { close(); return; }
    const keys = isKeysWord(query); // the list of keys stands alone: nothing to read, nothing to choose, Up and Down scroll it
    const now = keys ? { busy: false, failed: [] } : read.read(query);
    lines = keys ? [] : findLines(query, now, { routes: ROUTES, nameOf: screenName });
    const kept = chosen === null ? -1 : lines.findIndex((l) => l.href === chosen);
    active = kept >= 0 ? kept : lines.length && !onVideos() ? 0 : -1;
    pop.hidden = false;
    // On a narrow window the list covers the page from the foot of the bar down.
    pop.style.setProperty('--find-top', `${Math.max(0, Math.round(el.getBoundingClientRect?.().bottom ?? 0))}px`);
    box.setAttribute('aria-expanded', 'true');
    keysEl.hidden = !keys;
    keysEl.innerHTML = keys ? String(keysView(screenName)) : '';
    list.innerHTML = linesView(lines, active).map(String).join('');
    note.textContent = noteText({ lines, query, busy: now.busy, failed: now.failed, keys });
    // Nothing anywhere: the sheet says what Enter does, and that line is the one way on (on Videos the page shows it already).
    const nowhere = !keys && !lines.length && !now.busy && !now.failed?.length && !onVideos();
    on.hidden = !nowhere;
    on.textContent = nowhere ? fmt(T.lookVideos, { query: query.trim() }) : '';
    mark();
    timers.clearTimeout(sayTimer);
    sayTimer = timers.setTimeout(() => {
      const text = saidText({ lines, busy: now.busy, failed: now.failed, keys });
      if (said.textContent !== text) said.textContent = text;
    }, SAY_AFTER_MS);
  }

  function close() {
    timers.clearTimeout(sayTimer);
    pop.hidden = true;
    lines = [];
    active = -1;
    chosen = null;
    said.textContent = '';
    box.setAttribute('aria-expanded', 'false');
    box.removeAttribute('aria-activedescendant');
    read.close();
  }

  function pick(line) {
    close();
    picked(line);
    if (line.kind === 'brief') brief();
    else go(line.href);
  }

  function move(step) {
    if (!open()) { paint(); return; }
    if (!keysEl.hidden) { pop.scrollBy?.({ top: step * 80 }); return; }
    if (!lines.length) return;
    active = active < 0 ? (step > 0 ? 0 : lines.length - 1) : (active + step + lines.length) % lines.length;
    chosen = lines[active].href;
    mark();
  }

  const KEYS = {
    ArrowDown: () => move(1),
    ArrowUp: () => move(-1),
    Enter: () => {
      if (!open()) { paint(); return; }
      if (lines[active]) { pick(lines[active]); return; }
      const reading = !isKeysWord(box.value) && read.read(box.value).busy;
      if (reading && !onVideos()) return; // the list stays and fills by itself
      close();
      // Nothing found anywhere: My videos shows what the box holds, as it always has.
      if (!onVideos() && !isKeysWord(box.value)) go('#/videos');
    },
    Escape: () => {
      if (open()) { close(); return; }
      box.value = '';
      box.dispatchEvent(new win.Event('input', { bubbles: true }));
    },
  };

  box.addEventListener('input', () => { chosen = null; paint(); });
  box.addEventListener('focus', () => { if (box.value.trim()) paint(); });
  box.addEventListener('blur', () => close());
  box.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey || !Object.hasOwn(KEYS, ev.key)) return;
    if (ev.key === 'Escape' && !box.value && !open()) return;
    ev.preventDefault(); // Escape would else empty a search box by itself
    ev.stopPropagation(); // the screen under the bar has keys of its own
    KEYS[ev.key]();
  });
  pop.addEventListener('mousedown', (ev) => ev.preventDefault()); // the box keeps the focus, so the press reaches the line
  list.addEventListener('error', onPictureError, true);
  list.addEventListener('click', (ev) => {
    const row = ev.target.closest?.('[data-i]');
    if (row && lines[Number(row.dataset.i)]) pick(lines[Number(row.dataset.i)]);
  });
  pop.querySelector('.find-close').addEventListener('click', close); // a narrow window: the list covers the page, and a phone has no Escape
  win.addEventListener('hashchange', close);
  return Object.freeze({ close });
}
