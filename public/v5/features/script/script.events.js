// App v5 P1B (PR B5): what a click or a key on the Script screen means. The views mark each control with a data attribute
// (data-tag, data-pick, data-hook, data-hk, data-ask, data-chip, data-undo, data-act, data-old, data-old-look, data-ways..., data-tell..., data-two...); this maps them to controller calls.
// Pure: no DOM needed, so it runs under node --test. The route only finds the control (closest button) and calls these.
import { isSubmitKey } from '../home/home.model.js';

const FIX = new Set(['write', 'retry', 'reload']);
const SIMPLE_ACT = Object.freeze({ plan: 'plan', ask: 'ask', next: 'next' });
const OLD = Object.freeze({ toggle: 'oldToggle', all: 'oldAll', close: 'oldClose', back: 'oldAsk', confirm: 'oldConfirm', cancel: 'oldKeep' }); // Earlier versions
const WAYS = Object.freeze({ close: 'waysClose', ask: 'waysAsk', more: 'waysMore', again: 'waysAgain', confirm: 'waysConfirm', cancel: 'waysKeep', undo: 'waysUndo' }); // Other ways
const TELL = Object.freeze({ say: 'tellSay', later: 'tellLater', close: 'tellClose', free: 'tellFree' }); // What was wrong?
const TWO = Object.freeze({ open: 'twoOpen', close: 'twoClose', ask: 'twoAsk', more: 'twoMore', again: 'twoAgain', none: 'twoNone', confirm: 'twoConfirm', cancel: 'twoKeep' }); // Two new scripts
const ADD = Object.freeze({ open: 'addOpen', close: 'addClose', again: 'addAgain', save: 'addSave', yes: 'addYes', keep: 'addKeep' }); // A new line
const index = (value) => (/^\d{1,3}$/.test(String(value)) ? Number(value) : null);

/** The action of a clicked control (`el.dataset` and `el.disabled`), or null when it means nothing here (a link goes by itself). */
export function clickAction(el) {
  const d = el?.dataset;
  if (!d || el.disabled) return null;
  if (d.tag) return { type: 'tag', lineId: d.tag };
  if (d.pick) return { type: 'pick', look: d.pick };
  if (d.hook !== undefined) return index(d.hook) === null ? null : { type: 'hook', index: index(d.hook) };
  if (d.hk === 'confirm') return { type: 'hookConfirm' };
  if (d.hk === 'cancel') return { type: 'hookCancel' };
  if (d.edit) return { type: 'editOpen', lineId: d.edit };
  if (d.le === 'save') return { type: 'editSave' };
  if (d.le === 'confirm') return { type: 'editConfirm' };
  if (d.le === 'cancel') return { type: 'editCancel' };
  if (d.ask === 'confirm') return { type: 'askConfirm' };
  if (d.ask === 'cancel') return { type: 'askCancel' };
  if (d.chip !== undefined) return index(d.chip) === null ? null : { type: 'chip', index: index(d.chip) };
  if (d.undo) return { type: 'undo', pickId: d.undo };
  if (d.oldLook) return { type: 'oldLook', id: d.oldLook };
  if (OLD[d.old]) return { type: OLD[d.old] };
  if (d.waysOpen) return { type: 'waysOpen', lineId: d.waysOpen };
  if (d.waysPick) return { type: 'waysPick', key: d.waysPick };
  if (d.waysTake) return { type: 'waysTake', label: d.waysTake };
  if (WAYS[d.ways]) return { type: WAYS[d.ways] };
  if (d.tellTag) return { type: 'tellSay', tag: d.tellTag };
  if (d.tellYes !== undefined) return index(d.tellYes) === null ? null : { type: 'tellYes', index: index(d.tellYes) };
  if (d.tellUndo !== undefined) return index(d.tellUndo) === null ? null : { type: 'tellUndo', index: index(d.tellUndo) };
  if (TELL[d.tell]) return { type: TELL[d.tell] };
  if (d.twoTake) return { type: 'twoTake', label: d.twoTake };
  if (TWO[d.two]) return { type: TWO[d.two] };
  if (ADD[d.al]) return { type: ADD[d.al] };
  if (SIMPLE_ACT[d.act]) return { type: SIMPLE_ACT[d.act] };
  if (FIX.has(d.act)) return { type: 'fix', action: d.act };
  return null;
}

/** Which question is open: 'hook', 'ask' (a new script, from the box or the state panel), 'old' (bring a version back), 'ways' (take another way), 'two' (use a new script), 'edit' (the words of a line), or null. */
export function askingOf(ui) {
  if ((ui.hookStep ?? null) !== null) return 'hook';
  if (ui.askStep === 'warn' || ui.fixStep === 'warn') return 'ask';
  if (ui.old?.step === 'warn') return 'old';
  if (ui.ways?.take) return 'ways';
  if (ui.two?.take) return 'two';
  if (ui.addLine?.ask) return 'add';
  return (ui.editLine ?? null) !== null ? 'edit' : null;
}

/** The action of a key. With the look menu open: Up and Down move, Escape closes, Tab closes and lets the focus go on. Else Escape closes an open question. */
export function keyAction(ev, { menuOpen, asking = null }) {
  if (menuOpen) {
    if (ev.key === 'ArrowDown') return { type: 'move', delta: 1, prevent: true };
    if (ev.key === 'ArrowUp') return { type: 'move', delta: -1, prevent: true };
    if (ev.key === 'Escape') return { type: 'closeMenu', prevent: true };
    if (ev.key === 'Tab') return { type: 'closeMenu', prevent: false };
    return null;
  }
  if (asking && ev.key === 'Escape') return { type: { hook: 'hookCancel', edit: 'editCancel', old: 'oldKeep', ways: 'waysKeep', two: 'twoKeep', add: 'addKeep' }[asking] ?? 'askCancel', prevent: true };
  if (ev.target?.id === 'ask-text' && isSubmitKey(ev)) return { type: 'ask', prevent: true };
  return null;
}

const FOCUS_ATTRS = Object.freeze([['tag', 'data-tag'], ['pick', 'data-pick'], ['hook', 'data-hook'], ['hk', 'data-hk'], ['ask', 'data-ask'], ['chip', 'data-chip'], ['undo', 'data-undo'], ['act', 'data-act'], ['hold', 'data-hold'], ['edit', 'data-edit'], ['le', 'data-le'], ['oldLook', 'data-old-look'], ['old', 'data-old'], ['waysOpen', 'data-ways-open'], ['waysPick', 'data-ways-pick'], ['waysTake', 'data-ways-take'], ['ways', 'data-ways'], ['tellTag', 'data-tell-tag'], ['tellYes', 'data-tell-yes'], ['tellUndo', 'data-tell-undo'], ['tell', 'data-tell'], ['twoTake', 'data-two-take'], ['two', 'data-two'], ['al', 'data-al']]);
const PLAIN = /^[\w-]{1,40}$/;

/** A selector that finds this control again after the screen is drawn anew (so the focus stays), or null. */
export function focusSelector(el) {
  if (!el) return null;
  for (const [key, attr] of FOCUS_ATTRS) {
    const value = el.dataset?.[key];
    if (value !== undefined) return PLAIN.test(value) ? `[${attr}="${value}"]` : null;
  }
  return el.id && PLAIN.test(el.id) ? `#${el.id}` : null;
}

/** Calls the controller for an action. A look pick belongs to the line whose menu is open. */
export async function runAction(ctl, a) {
  switch (a.type) {
    case 'tag': return ctl.openMenu(a.lineId);
    case 'pick': return ctl.ui.menu ? ctl.pickLook(ctl.ui.menu.lineId, a.look) : undefined;
    case 'hook': return ctl.chooseHook(a.index);
    case 'hookConfirm': return ctl.confirmHook();
    case 'hookCancel': return ctl.cancelHook();
    case 'editOpen': return ctl.openEdit(a.lineId);
    case 'editSave': return ctl.saveEdit();
    case 'editConfirm': return ctl.confirmEdit();
    case 'editCancel': return ctl.cancelEdit();
    case 'askConfirm': return ctl.askConfirm();
    case 'askCancel': return ctl.askCancel();
    case 'chip': return ctl.askChip(a.index);
    case 'undo': return ctl.undo(a.pickId);
    case 'oldToggle': return ctl.oldToggle();
    case 'oldAll': return ctl.oldAll();
    case 'oldLook': return ctl.oldLook(a.id);
    case 'oldClose': return ctl.oldClose();
    case 'oldAsk': return ctl.oldAsk();
    case 'oldKeep': return ctl.oldKeep();
    case 'oldConfirm': return ctl.oldConfirm();
    case 'waysOpen': return ctl.waysOpen(a.lineId);
    case 'waysClose': return ctl.waysClose();
    case 'waysPick': return ctl.waysPick(a.key);
    case 'waysAsk': return ctl.waysAsk();
    case 'waysMore': return ctl.waysMore();
    case 'waysAgain': return ctl.waysAgain();
    case 'waysTake': return ctl.waysTake(a.label);
    case 'waysKeep': return ctl.waysKeep();
    case 'waysConfirm': return ctl.waysConfirm();
    case 'waysUndo': return ctl.waysUndo();
    case 'tellSay': return ctl.tellSay(a.tag);
    case 'tellYes': return ctl.tellYes(a.index);
    case 'tellUndo': return ctl.tellUndo(a.index);
    case 'tellLater': return ctl.tellLater();
    case 'tellClose': return ctl.tellClose();
    case 'tellFree': return ctl.tellFree();
    case 'twoOpen': return ctl.twoOpen();
    case 'twoClose': return ctl.twoClose();
    case 'twoAsk': return ctl.twoAsk();
    case 'twoMore': return ctl.twoMore();
    case 'twoAgain': return ctl.twoAgain();
    case 'twoTake': return ctl.twoTake(a.label);
    case 'twoKeep': return ctl.twoKeep();
    case 'twoConfirm': return ctl.twoConfirm();
    case 'twoNone': return ctl.twoNone();
    case 'addOpen': return ctl.addOpen();
    case 'addClose': return ctl.addClose();
    case 'addAgain': return ctl.addAgain();
    case 'addSave': return ctl.addSave();
    case 'addYes': return ctl.addSave(true);
    case 'addKeep': return ctl.addKeep();
    case 'plan': return ctl.plan();
    case 'ask': return ctl.ask();
    case 'next': return ctl.next();
    case 'fix': return ctl.fix(a.action);
    case 'move': return ctl.moveMenu(a.delta);
    case 'closeMenu': return ctl.closeMenu({ focus: a.focus !== false });
    default: return undefined;
  }
}
