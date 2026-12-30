// App v5 (UI3 D1b): how the Post screen uses the three decisions about the whole video. Kept out of post.route.js so it can run under
// test with a stand-in for the page. The OK for a video is the Review screen's own Approve box (features/approve/), with a question
// first; Reject and Cancel video are decide.flow.js. $ = look up an element of the screen, here() = this screen is still shown,
// state() = the screen's data, load() = read the video again, blocked() = something else is on its way, captionDirty() = typed, not saved,
// unsaved() = why another part of the screen holds the OK ('' = it does not).
import { approveSlot } from '../approve/approve.slot.js';
import { reviewModel } from '../review/review.model.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { decide as D } from '../../strings/en.decide.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { beforeApproval } from './states.model.js';
import { createDecide } from './decide.flow.js';
import { decideApi } from './decide.api.js';
import { videoChoices, showsDone, boxShown } from './decide.model.js';
import { anyInFlight } from './post.gate.js';
import { panelView, actsView, againView } from './decide.view.js';
import { endedOk } from './head.model.js';
import { currentApprovalId } from '../review/review.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

export function createDecideWire({ id, api, $, here, state, load, blocked = () => false, captionDirty = () => false, unsaved = () => '' }) {
  let slot = null;
  let approving = false;
  let memory;
  const memo = Object.freeze({ get: () => memory, set: (value) => { memory = value; } });
  const detail = () => state().raw?.detail ?? null;
  const say = (text) => { const el = $('#p-decide-say'); if (el && el.textContent !== text) el.textContent = text; };

  const flow = createDecide({
    calls: decideApi(api, id), contentId: id, reload: () => load(), detail, blocked: () => approving || blocked(),
    onChange: (s) => { if (!here()) return; drawActs(); say(s.done); applyFocus(s); },
    onJobs: () => { if (here()) drawActs(); },
  });

  /** Redraws the buttons and the question; a control of theirs that had the focus gets it back. */
  function drawActs() {
    const el = $('#p-decide-acts');
    if (!el) return;
    const active = globalThis.document?.activeElement;
    const own = active && ['pd-why', 'pd-err'].includes(active.id) ? `#${active.id}` : active?.dataset?.pd && `[data-pd="${active.dataset.pd}"]`;
    const held = active && el.contains(active) ? own : '';
    el.innerHTML = String(actsView(videoChoices(detail()), flow.state()));
    const fold = el.closest?.('details');
    if (fold && (flow.state().step || flow.state().error)) fold.open = true; // an open question or a failure is never folded away
    if (!held) return;
    // The sentence he was on can go (its change ended): then the button that had asked, else the status line.
    focusInPlace(el.querySelector(held) ?? el.querySelector(`[data-pd="${flow.state().opener}"]`) ?? $('#p-decide-say'));
  }

  function applyFocus(s) {
    const target = { confirm: '[data-pd="no"]', field: '#pd-why', error: '#pd-err', opener: `[data-pd="${s.opener}"]`, status: '' }[s.focus];
    if (target === undefined) return;
    const el = target ? $('#p-decide-acts')?.querySelector(target) : null;
    focusInPlace(el && !el.disabled ? el : errorOrStatus());
  }

  /** Where the focus goes when its control is gone: the sentence that says why, else the status line. */
  const errorOrStatus = () => $('#p-decide-acts')?.querySelector('#pd-err') ?? $('#p-decide-say');

  const dropSlot = () => { slot?.cleanup(); slot = null; };

  function mountSlot() {
    const el = $('#p-approve');
    if (!el) return;
    slot = approveSlot.mount(el, {
      detail: detail(), api, memo, ask: true, reload: afterApprove,
      blocked: () => unsaved() || (captionDirty() ? D.saveCaption : blocked() || flow.state().busy ? D.busyElsewhere : ''),
      onBusy: (on) => { approving = on; },
    });
  }

  /** The Approve box asks for this after every answer: read again, then say only what the reading shows. Never throws. */
  async function afterApprove() {
    try {
      await load();
    } catch {
      if (!here()) return;
      const el = $('#p-approve');
      dropSlot();
      if (el) el.innerHTML = '';
      flow.lost();
      return;
    }
    if (!here()) return;
    if (showsDone('approve', detail())) {
      const n = detail().version?.version_no;
      say(Number.isInteger(n) ? fmt(D.approve.done, { n }) : D.approve.doneNoNo);
      $('#p-decide-say')?.focus();
      return;
    }
    // Not approved: the new box says why. The focus stays beside that sentence: its button, else its first box not ticked.
    const button = $('#p-approve')?.querySelector('[data-go]');
    if (!button) { say(D.movedOn); $('#p-decide-say')?.focus(); return; } // no box any more: the video went on elsewhere
    (!button.disabled ? button : slot?.focusTarget() ?? $('#p-decide-say'))?.focus();
  }

  /** The screen read the video again: the whole panel is drawn from the new reading, with a fresh Approve box. look = it read by itself: what he unfolded stays open. */
  function afterLoad({ look = false } = {}) {
    if (!here()) return;
    const panel = $('#p-decide');
    if (!panel) return;
    const again = $('#p-again');
    const active = globalThis.document?.activeElement;
    const inside = (el) => Boolean(active && el?.contains?.(active));
    const held = inside(panel) || inside(again);
    const unfolded = look && Boolean(panel.querySelector('details')?.open);
    dropSlot();
    say('');
    const now = detail();
    const before = flow.state();
    if (now) flow.refresh();
    const choices = videoChoices(now);
    // Only an OK that ended brings the Approve box here: a video that never had one is approved on Check.
    const ended = now && choices.review && endedOk(now, currentApprovalId(now));
    if (again) again.innerHTML = ended ? String(againView(reviewModel(now, { now: Date.now() }))) : '';
    panel.innerHTML = now ? String(panelView(choices, flow.state().error)) : '';
    if (!now) return;
    const fold = unfolded ? panel.querySelector('details') : null;
    if (fold) fold.open = true;
    drawActs();
    mountSlot();
    flow.checkJobs();
    const closed = before.step && !flow.state().step;
    if (closed || (held && !panel.contains(globalThis.document.activeElement) && !again?.contains?.(globalThis.document.activeElement))) errorOrStatus()?.focus();
  }

  /** A click on a button with data-pd. */
  function onClick(t) {
    const kind = t.dataset.pd;
    if (kind === 'no') return flow.cancel();
    if (kind === 'go') return flow.submit($('#p-decide-acts')?.querySelector('#pd-why')?.value);
    // A second press on an opener while its question is open: to the keep button, nothing else.
    if (flow.state().step) return focusInPlace($('#p-decide-acts')?.querySelector('[data-pd="no"]'));
    return flow.press(kind);
  }

  /** A change elsewhere on the screen has ended: a sentence that told him to wait for it is not true any more. */
  function settled() {
    flow.settled();
    slot?.unsay(D.busyElsewhere);
  }

  /** Escape inside the open question closes it, as the keep button does. true = handled. */
  function onKey(ev) {
    if (ev?.key !== 'Escape' || !ev.target?.closest?.('.pd-step')) return false;
    const s = flow.state();
    if (!s.step || s.busy) return false;
    flow.cancel();
    ev.preventDefault();
    return true;
  }

  /** Typing in the reason box. true = it was that box. */
  function onInput(el) {
    if (el?.id !== 'pd-why') return false;
    flow.typed(el.value);
    return true;
  }

  const flags = () => ({ decision: flow.state().busy, approval: approving });
  return Object.freeze({
    afterLoad, onClick, onKey, onInput, flags, settled,
    busy: () => anyInFlight(flags()),
    stop: dropSlot,
  });
}

/** The head's line for a rejected or cancelled video, or ''. */
export const stoppedLine = (detail) => {
  const { stopped } = videoChoices(detail);
  return stopped ? D.stopped[stopped] : '';
};
/** Why the post button is off without an OK: it points at the box below only when this screen has one, at Review only while it takes an OK. */
export const reasonNoOk = (detail) => {
  const waiting = beforeApproval(detail?.item?.state ?? '');
  if (waiting) return `${postExtra.approval.noOk} ${waiting}`;
  return videoChoices(detail).review && boxShown(reviewModel(detail, { now: Date.now() })) ? D.noOkHere : STRINGS.post.noOk;
};
