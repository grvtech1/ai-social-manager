// App v5 (UI3 D1a): how the Post screen uses the after-Post buttons. Kept out of post.route.js so it can run under test with a stand-in for the page.
// It holds no state of its own: the flow (after-post.flow.js) does. It knows the page only through what it is given:
// $ = look up an element of the screen, here() = this screen is still the one shown, state() = the screen's data, load() = read the video again,
// now() = the clock (a test sets it).
import { createWriteGuard } from '../../core/write-guard.js';
import { statesView } from './states.view.js';
import { linesFor } from './states.model.js';
import { afterApi } from './after-post.api.js';
import { createAfterPost } from './after-post.flow.js';
import { findAction, PHONE_LIMITED } from './after-post.model.js';
import { withoutTryAgain } from './catch-up.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const EXPORT = Object.freeze({ kind: 'export' });
const FIELD_OF = Object.freeze({ 'after-date': 'date', 'after-time': 'time', 'after-url': 'url' });
const buttonOf = ({ kind, key }) => `[data-after="${kind}"]${key ? `[data-key="${key}"]` : ''}`;

export function createAfterWire({ id, api, $, here, state, load, ended = () => {}, now = Date.now, offered = () => [] }) {
  /** The posts as the screen shows them: no send where the platform cannot take the video, no Try again beside "Post it now" (offered()). */
  const shown = () => (state().data ? withoutTryAgain(linesFor(state().data.states, state().rows), offered()) : []);
  /** The button of this kind (on this platform) in the video as it is now; Export is one button for the whole video. */
  const find = (kind, key) => {
    if (kind === 'export') return state().data?.canExport ? EXPORT : null;
    // I posted it myself with no post yet: the offers of a platform that has no row.
    return findAction(shown(), kind, key) ?? (kind === 'postedMyself' ? (state().data?.manual ?? []).find((a) => a.key === key) ?? null : null);
  };
  const phone = () => state().canWrite === false; // the phone is known from the one ai-picks request; unknown (null) is treated as the laptop

  const allow = createWriteGuard();
  const flow = createAfterPost({
    calls: afterApi(api), contentId: id, reload: () => load(), find, context: () => ({ tz: state().data.tz, posts: state().raw?.posts ?? [], approvalId: state().data.approvalId ?? null }), now, phone,
    onChange: (s) => { if (!here()) return; draw(); applyFocus(s); if (!s.busy) ended(); },
  });

  function draw() {
    const data = state().data;
    $('#p-states').innerHTML = String(statesView(shown(), { state: flow.state(), phone: phone(), limited: PHONE_LIMITED, canExport: Boolean(data?.canExport), gone: Boolean(data?.gone), manual: data?.manual ?? [], exportOnly: Boolean(data?.rules?.exportOnly), tz: data?.tz, contentId: id, live: state().live, unfolded: Boolean($('#p-states details.by-hand[open]')), moreOpen: shown().filter((e) => $(`#p-states details.pa-more[data-key="${e.key}"][open]`)).map((e) => e.key) }));
    const say = $('#p-after-say');
    if (say.textContent !== flow.state().done) say.textContent = flow.state().done; // only when it changed: a reader says it once
  }

  /** The flow says where focus goes: the answer's Cancel, the field to fix, the button that was pressed, or Try again after a failure. A button that is gone or off is never replaced by another one: the status line takes the focus. */
  function applyFocus(s) {
    const target = { confirm: '[data-after="no"]', repeat: '[data-after="repeat"]', field: `#after-${s.field || 'date'}`, opener: s.opener ? buttonOf(s.opener) : '' }[s.focus];
    if (!target) return;
    const el = $(target);
    focusInPlace(el && !el.disabled ? el : $('#p-after-say'));
  }

  /** The screen read the video again: the flow keeps or closes what is open, then the panel is drawn from the new read. */
  function afterLoad() {
    if (!here()) return;
    const before = flow.state();
    const now = flow.refresh();
    draw();
    if (now !== before) applyFocus(now);
  }

  /** The offers changed, with no new reading: draw again. An open Try again question whose button went with them closes, as after a reading. */
  function offersChanged() {
    if (!here()) return;
    if (flow.state().step && flow.state().action?.kind === 'tryAgain') afterLoad();
    else draw();
  }

  /** A click on a button with data-after. */
  function onClick(t) {
    const kind = t.dataset.after;
    if (kind === 'go') return flow.submit({ date: $('#after-date')?.value, time: $('#after-time')?.value, url: $('#after-url')?.value });
    if (kind === 'no') return flow.cancel();
    // A second press on an opener while its question is open: to the keep button, nothing else.
    if (flow.state().step) return focusInPlace($('[data-after="no"]'));
    const s = flow.state();
    if (s.busy || s.stale) return;
    const action = kind === 'repeat' ? s.failed : { kind, key: t.dataset.key };
    if (!action?.ask && ['tryAgain', 'export', 'checkPlatform'].includes(action?.kind) && !allow(action.kind + ':' + (action.key ?? ''))) return;
    if (kind === 'repeat') return flow.repeat();
    if (kind === 'export') return find('export') ? flow.press(EXPORT) : undefined;
    return flow.press(find(kind, t.dataset.key));
  }

  /**
   * A key pressed anywhere on the screen. Escape inside the open question or form closes it, as Cancel does (the focus goes back to the button that
   * opened it); not while a request is on its way. Enter is left as it is. true = handled.
   */
  function onKey(ev) {
    if (ev?.key !== 'Escape' || !ev.target?.closest?.('.pa-step')) return false;
    const s = flow.state();
    if (!s.step || s.busy) return false;
    flow.cancel();
    ev.preventDefault();
    return true;
  }

  /** Typing in the open form or question. true = it was one of this panel's fields (kept in the flow, so a redraw does not lose it). */
  function onInput(el) {
    const field = FIELD_OF[el?.id];
    if (!field) return false;
    flow.typed(field, el.value);
    return true;
  }

  return Object.freeze({ flow, afterLoad, draw, offersChanged, onClick, onInput, onKey });
}
