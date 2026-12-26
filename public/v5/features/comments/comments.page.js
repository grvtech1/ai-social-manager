// App v5 Comments, the desk itself: draws the controller's state into the page and keeps what a redraw must not break: the caret in his
// answer, the countdown, the address. Browser only; the rules are in the *.model.js and *.ctl.js files.
import { createRedraw } from '../../core/redraw.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { headline, cutOf, mainButton, replyProblem, tabsOf, ageOfLook } from './comments.model.js';
import { PAGE, headView, tabsView, trayView, loadingView, failedView, emptyView, noteView, heldView, asideView, leaveView, moreView } from './comments.view.js';
import { sheetView, countText } from './sheet.view.js';
import { compareView } from './compare.flow.js';
import { SEND_DELAY_MS } from './send.flow.js';
import { listen } from './comments.events.js';

export const NARROW = '(max-width: 1100px)';
const TICK_MS = 250;

export function mountDesk(view, { controller, session, win = window }) {
  view.innerHTML = String(PAGE);
  const doc = view.ownerDocument;
  const $ = (id) => view.querySelector(`#${id}`);
  const slot = (name) => createRedraw($(`cm-${name}-slot`), doc);
  const draw = Object.fromEntries(['head', 'held', 'state', 'tabs', 'tray', 'aside', 'ask', 'note', 'more'].map((name) => [name, slot(name)]));
  const narrow = win.matchMedia(NARROW);
  const stillness = win.matchMedia('(prefers-reduced-motion: reduce)');
  const sheetSlot = $('cm-sheet-slot');
  let sheetMarkup = '';
  let sheetId = null;
  let composing = false;
  let alive = true;

  /** The id the page is showing as its sheet: on a phone only once he opened one. */
  const shownId = () => (narrow.matches && !controller.state.open ? null : controller.look().item?.id ?? null);

  function sheetOf(item, parts) {
    const { state } = controller;
    const wait = session.flow.state(item.id);
    return String(sheetView({
      item,
      text: controller.textOf(item),
      connected: controller.connected(item),
      drafting: state.drafting.has(item.id),
      wait: wait ? { phase: wait.phase, seconds: SEND_DELAY_MS / 1000, left: SEND_DELAY_MS } : null,
      standard: controller.isStandard(item),
      unsure: session.unsure.has(item.id),
      ready: state.ready.get(item.id),
      failedWhy: session.notes.has(item.id) && !wait ? session.notes.get(item.id) : '',
      topicDone: session.topics.has(item.id),
      inLater: parts.later.some((i) => i.id === item.id),
      comparing: state.compare?.id === item.id,
      compare: state.compare?.id === item.id ? compareView(state.compare) : '',
    }));
  }

  const grow = () => {
    const box = $('cm-text');
    if (!box) return;
    box.rows = 3;
    while (box.scrollHeight > box.clientHeight + 2 && box.rows < 10) box.rows += 1;
  };

  /** Writes the sheet only when it changed; the caret, the selection and the focus stay where he had them. */
  function drawSheet(markup, id) {
    if (markup === sheetMarkup || composing) return;
    const active = doc.activeElement;
    const inside = sheetSlot.contains(active);
    const key = inside ? active.dataset.focus : null;
    const caret = key === 'text' ? [active.selectionStart, active.selectionEnd] : null;
    const moved = id !== sheetId;
    sheetSlot.innerHTML = markup;
    sheetMarkup = markup;
    sheetId = id;
    grow();
    const picture = sheetSlot.querySelector('.cm-print img');
    picture?.addEventListener('error', () => {
      const blank = doc.createElement('span');
      blank.className = 'cm-blank';
      blank.textContent = picture.dataset.title;
      picture.closest('.cm-print').classList.add('cm-print-blank');
      picture.replaceWith(blank);
    }, { once: true });
    if (!inside) return;
    // Another comment: its name takes the focus, never its button, so a key he is still pressing sends nothing.
    const again = !moved && key ? sheetSlot.querySelector(`[data-focus="${key}"]`) : null;
    const target = again ?? (moved ? null : sheetSlot.querySelector('[data-focus="main"]')) ?? $('cm-sheet-h');
    target?.focus({ preventScroll: true });
    if (caret && again) again.setSelectionRange(...caret);
  }

  /** The countdown is written into its own places, so the sheet is not drawn again every second. */
  function tick() {
    for (const el of view.querySelectorAll('[data-count]')) {
      const wait = session.flow.state(el.dataset.count);
      if (!wait || wait.phase !== 'wait') continue;
      const words = el.dataset.name === undefined ? fmt(COM.wait.count, { n: wait.seconds }) : fmt(COM.wait.other, { name: el.dataset.name, n: wait.seconds });
      if (el.textContent !== words) el.textContent = words;
    }
    const line = $('cm-shrink');
    const wait = line ? session.flow.state(sheetId) : null;
    if (!wait || stillness.matches) return;
    line.animation ??= line.animate([{ transform: `scaleX(${wait.left / SEND_DELAY_MS})` }, { transform: 'scaleX(0)' }], { duration: Math.max(1, wait.left), fill: 'forwards' });
    if (session.asking()) line.animation.pause();
    else if (line.animation.playState === 'paused') line.animation.play();
  }

  function paint() {
    if (!alive) return;
    const { state } = controller;
    const ready = state.status === 'ready';
    const seen = ready ? controller.look() : null;
    const empty = ready && !seen.parts.pile.length && !(state.cat === 'later' && seen.parts.later.length);
    const desk = $('cm-desk');
    const cut = ready ? cutOf({ rows: state.rows, count: state.count, parts: seen.parts, hidden: state.hidden }) : null;
    draw.head(ready && !empty ? String(headView({ line: headline(seen.parts, cut) })) : ''); // the calm card says it itself
    if (state.status === 'loading') draw.state(String(loadingView()));
    else if (state.status === 'failed') draw.state(String(failedView(state.error.replace(/[.!?]+$/, ''))));
    else if (empty) {
      draw.state(String(emptyView({
        lookedText: ageOfLook(state.count?.lastLookedAt), looking: state.looking, note: state.lookNote, fetchOn: state.fetchOn, later: seen.parts.later.length,
        missing: ['youtube', 'instagram'].filter((p) => state.accounts?.[p] && state.accounts[p].status !== 'connected'),
      })));
    } else draw.state('');
    desk.hidden = !ready || empty;
    view.firstElementChild.classList.toggle('cm-reading', !desk.hidden && narrow.matches && state.open);
    if (!desk.hidden) {
      const { parts, shown, item } = seen;
      draw.tabs(String(tabsView(tabsOf(parts, state.cat), { cut })));
      draw.tray(String(trayView(shown, {
        currentId: shownId(), limit: state.limit,
        written: (i) => Boolean(controller.textOf(i).trim()) && i.sendState !== 'check',
        seconds: (i) => (session.flow.state(i.id)?.phase === 'wait' ? SEND_DELAY_MS / 1000 : null),
      })));
      if (item) drawSheet(sheetOf(item, parts), item.id);
      else drawSheet('', null);
    } else drawSheet('', null);
    const here = desk.hidden || (narrow.matches && !state.open) ? null : sheetId;
    const all = ready ? seen : null;
    draw.held(all ? String(heldView(all.held)) : '');
    draw.aside(ready ? String(asideView(state.ignored, state.asideOpen)) : '');
    draw.note(String(noteView(state.strip, session.flow.waiting().filter((id) => id !== here).map((id) => ({ id, ...session.flow.state(id), seconds: SEND_DELAY_MS / 1000 })), state.aside)));
    const asked = session.asking();
    if (draw.ask(asked ? String(leaveView()) : '') && asked) $('cm-ask-slot').querySelector('[data-focus="leave-no"]')?.focus();
    draw.more(state.status === 'loading' ? '' : String(moreView()));
    tick();
  }

  /** Typing changes only the button, the count and the line under the box: the box itself is never written over. */
  function typed(box) {
    const id = box.dataset.id;
    controller.setText(id, box.value);
    const item = controller.look().item;
    if (!item || item.id !== id) return;
    grow();
    const button = mainButton(item, { text: box.value, connected: controller.connected(item), drafting: controller.state.drafting.has(id) });
    const main = sheetSlot.querySelector('[data-act="main"]');
    if (button && main) {
      main.textContent = button.label;
      main.disabled = button.disabled;
    }
    const problem = replyProblem(box.value, item.replyLimit);
    const counter = $('cm-counter');
    counter.textContent = countText(box.value, item.replyLimit);
    counter.classList.toggle('cm-bad', problem?.kind === 'over');
    const help = $('cm-help');
    if (help) {
      const fresh = doc.createElement('div');
      fresh.innerHTML = sheetOf(item, controller.look().parts);
      help.innerHTML = fresh.querySelector('#cm-help')?.innerHTML ?? '';
    }
    sheetMarkup = null; // the next redraw writes the sheet from what he typed, the empty one too
  }

  const stop = listen({ view, win, controller, session, narrow, paint, typed, shownId, composing: (on) => { composing = on; if (!on) paint(); } });
  const timer = win.setInterval(tick, TICK_MS);
  return Object.freeze({
    paint,
    say: (words) => { const at = $('cm-say'); if (at) at.textContent = words; },
    destroy() {
      alive = false;
      win.clearInterval(timer);
      stop();
    },
  });
}
