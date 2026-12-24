// App v5 P1B (PR B5): what a click or a key on the Script screen means. The views mark every control with a data attribute; this maps
// them to controller calls. Pure: plain objects stand for the elements and keys, a recording stub stands for the controller.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clickAction, keyAction, askingOf, runAction, focusSelector } from '../public/v5/features/script/script.events.js';

const el = (dataset = {}, extra = {}) => ({ dataset, ...extra });

test('clickAction: each control gives its action; unknown controls give null', () => {
  assert.deepEqual(clickAction(el({ tag: 's3' })), { type: 'tag', lineId: 's3' });
  assert.deepEqual(clickAction(el({ pick: 'riso' })), { type: 'pick', look: 'riso' });
  assert.deepEqual(clickAction(el({ hook: '2' })), { type: 'hook', index: 2 });
  assert.deepEqual(clickAction(el({ hk: 'confirm' })), { type: 'hookConfirm' });
  assert.deepEqual(clickAction(el({ hk: 'cancel' })), { type: 'hookCancel' });
  assert.deepEqual(clickAction(el({ ask: 'confirm' })), { type: 'askConfirm' });
  assert.deepEqual(clickAction(el({ ask: 'cancel' })), { type: 'askCancel' });
  assert.deepEqual(clickAction(el({ chip: '1' })), { type: 'chip', index: 1 });
  assert.deepEqual(clickAction(el({ undo: 'pck_lookplan0001' })), { type: 'undo', pickId: 'pck_lookplan0001' });
  assert.deepEqual(clickAction(el({ act: 'plan' })), { type: 'plan' });
  assert.deepEqual(clickAction(el({ act: 'ask' })), { type: 'ask' });
  assert.deepEqual(clickAction(el({ act: 'next' })), { type: 'next' });
  for (const act of ['write', 'retry', 'reload']) assert.deepEqual(clickAction(el({ act })), { type: 'fix', action: act });
  assert.equal(clickAction(el({ act: 'edit' })), null, 'a link: the browser goes there');
  assert.equal(clickAction(el({})), null);
  assert.equal(clickAction(null), null);
  assert.equal(clickAction(el({ hook: 'x' })), null, 'not an index');
  assert.equal(clickAction(el({ hk: 'weird' })), null);
});

test('clickAction: a disabled control does nothing', () => {
  assert.equal(clickAction(el({ tag: 's3' }, { disabled: true })), null);
  assert.equal(clickAction(el({ hook: '1' }, { disabled: true })), null);
});

test('keyAction (menu open): Down and Up move, Escape closes and keeps the focus, Tab closes and lets the focus go on', () => {
  assert.deepEqual(keyAction({ key: 'ArrowDown' }, { menuOpen: true }), { type: 'move', delta: 1, prevent: true });
  assert.deepEqual(keyAction({ key: 'ArrowUp' }, { menuOpen: true }), { type: 'move', delta: -1, prevent: true });
  assert.deepEqual(keyAction({ key: 'Escape' }, { menuOpen: true }), { type: 'closeMenu', prevent: true });
  assert.deepEqual(keyAction({ key: 'Tab' }, { menuOpen: true }), { type: 'closeMenu', prevent: false });
  assert.equal(keyAction({ key: 'ArrowDown' }, { menuOpen: false }), null, 'the page scrolls as usual');
  assert.equal(keyAction({ key: 'Enter' }, { menuOpen: true }), null, 'Enter presses the focused look, as a button does');
});

test('keyAction: Enter in the ask box sends it, but not while a Hindi or other word is still being composed', () => {
  assert.deepEqual(keyAction({ key: 'Enter', target: { id: 'ask-text' } }, { menuOpen: false }), { type: 'ask', prevent: true });
  assert.equal(keyAction({ key: 'Enter', target: { id: 'ask-text' }, isComposing: true }, { menuOpen: false }), null);
  assert.equal(keyAction({ key: 'Enter', shiftKey: true, target: { id: 'ask-text' } }, { menuOpen: false }), null);
  assert.equal(keyAction({ key: 'Enter', target: { id: 'other' } }, { menuOpen: false }), null);
});

test('focusSelector: the control that has the focus is found again after the screen is drawn anew', () => {
  assert.equal(focusSelector(el({ tag: 's3' })), '[data-tag="s3"]');
  assert.equal(focusSelector(el({ hold: 'hk' })), '[data-hold="hk"]', 'a question that holds the focus keeps it over a redraw');
  assert.equal(focusSelector(el({ hook: '1' })), '[data-hook="1"]');
  assert.equal(focusSelector(el({ pick: 'riso' })), '[data-pick="riso"]');
  assert.equal(focusSelector(el({ chip: '0' })), '[data-chip="0"]');
  assert.equal(focusSelector(el({ act: 'plan' })), '[data-act="plan"]');
  assert.equal(focusSelector(el({ undo: 'pck_x1' })), '[data-undo="pck_x1"]');
  assert.equal(focusSelector(el({ hk: 'confirm' })), '[data-hk="confirm"]');
  assert.equal(focusSelector(el({ ask: 'cancel' })), '[data-ask="cancel"]');
  assert.equal(focusSelector(el({}, { id: 'ask-text' })), '#ask-text');
  assert.equal(focusSelector(el({})), null);
  assert.equal(focusSelector(null), null);
  assert.equal(focusSelector(el({ tag: 'a"]b' })), null, 'a value that is not a plain id is never put in a selector');
});

test('runAction: closing the menu by a click elsewhere does not pull the focus to the tag', async () => {
  const calls = [];
  await runAction({ closeMenu: (...a) => calls.push(a) }, { type: 'closeMenu', focus: false });
  await runAction({ closeMenu: (...a) => calls.push(a) }, { type: 'closeMenu' });
  assert.deepEqual(calls, [[{ focus: false }], [{ focus: true }]]);
});

test('runAction: each action calls its controller method with the right arguments', async () => {
  const calls = [];
  const rec = (name) => (...a) => { calls.push([name, ...a]); };
  const ctl = { openMenu: rec('openMenu'), pickLook: rec('pickLook'), moveMenu: rec('moveMenu'), closeMenu: rec('closeMenu'),
    chooseHook: rec('chooseHook'), confirmHook: rec('confirmHook'), cancelHook: rec('cancelHook'), askConfirm: rec('askConfirm'), askCancel: rec('askCancel'),
    askChip: rec('askChip'), undo: rec('undo'), plan: rec('plan'), ask: rec('ask'), next: rec('next'), fix: rec('fix'), ui: { menu: { lineId: 's3', active: 'clip' } } };
  const all = [{ type: 'tag', lineId: 's3' }, { type: 'pick', look: 'riso' }, { type: 'hook', index: 1 }, { type: 'hookConfirm' }, { type: 'hookCancel' },
    { type: 'askConfirm' }, { type: 'askCancel' }, { type: 'chip', index: 0 }, { type: 'undo', pickId: 'pck_x' }, { type: 'plan' }, { type: 'ask' }, { type: 'next' },
    { type: 'fix', action: 'retry' }, { type: 'move', delta: -1 }, { type: 'closeMenu' }];
  for (const a of all) await runAction(ctl, a);
  assert.deepEqual(calls, [['openMenu', 's3'], ['pickLook', 's3', 'riso'], ['chooseHook', 1], ['confirmHook'], ['cancelHook'], ['askConfirm'], ['askCancel'], ['askChip', 0],
    ['undo', 'pck_x'], ['plan'], ['ask'], ['next'], ['fix', 'retry'], ['moveMenu', -1], ['closeMenu', { focus: true }]]);
});

test('runAction: a pick uses the line whose menu is open (the look button does not carry the line)', async () => {
  const calls = [];
  const ctl = { pickLook: (...a) => calls.push(a), ui: { menu: { lineId: 's5', active: 'face' } } };
  await runAction(ctl, { type: 'pick', look: 'clip' });
  assert.deepEqual(calls, [['s5', 'clip']]);
  const none = { pickLook: (...a) => calls.push(a), ui: { menu: null } };
  await runAction(none, { type: 'pick', look: 'clip' });
  assert.equal(calls.length, 1, 'no open menu, no pick');
});

test('keyAction: Escape closes the open question, the hook one or the new script one; with none open it means nothing', () => {
  assert.deepEqual(keyAction({ key: 'Escape' }, { menuOpen: false, asking: 'hook' }), { type: 'hookCancel', prevent: true });
  assert.deepEqual(keyAction({ key: 'Escape' }, { menuOpen: false, asking: 'ask' }), { type: 'askCancel', prevent: true });
  assert.equal(keyAction({ key: 'Escape' }, { menuOpen: false, asking: null }), null);
  assert.equal(keyAction({ key: 'Enter' }, { menuOpen: false, asking: 'ask' }), null, 'Enter is the focused button\'s');
  assert.equal(askingOf({ hookStep: null, askStep: 'edit', fixStep: null }), null);
  assert.equal(askingOf({}), null);
  assert.equal(askingOf({ hookStep: 0 }), 'hook');
  assert.equal(askingOf({ hookStep: 'undo' }), 'hook');
  assert.equal(askingOf({ askStep: 'warn' }), 'ask');
  assert.equal(askingOf({ fixStep: 'warn' }), 'ask');
});

test('hand edit of a line: its buttons, Escape and the focus selector', async () => {
  assert.deepEqual(clickAction(el({ edit: 's3' })), { type: 'editOpen', lineId: 's3' });
  assert.deepEqual(clickAction(el({ le: 'save' })), { type: 'editSave' });
  assert.deepEqual(clickAction(el({ le: 'confirm' })), { type: 'editConfirm' });
  assert.deepEqual(clickAction(el({ le: 'cancel' })), { type: 'editCancel' });
  assert.equal(clickAction(el({ le: 'weird' })), null);
  assert.equal(clickAction(el({ edit: 's3' }, { disabled: true })), null);
  assert.equal(askingOf({ editLine: 's3' }), 'edit');
  assert.equal(askingOf({ editLine: null }), null);
  assert.equal(askingOf({ hookStep: 1, editLine: 's3' }), 'hook', 'an open hook question comes first');
  assert.deepEqual(keyAction({ key: 'Escape' }, { menuOpen: false, asking: 'edit' }), { type: 'editCancel', prevent: true });
  assert.equal(focusSelector({ dataset: { edit: 's3' } }), '[data-edit="s3"]');
  assert.equal(focusSelector({ dataset: { le: 'save' } }), '[data-le="save"]');
  assert.equal(focusSelector({ dataset: {}, id: 'le-text' }), '#le-text');
  const calls = [];
  const rec = (name) => (...a) => { calls.push([name, ...a]); };
  const ctl = { openEdit: rec('openEdit'), saveEdit: rec('saveEdit'), confirmEdit: rec('confirmEdit'), cancelEdit: rec('cancelEdit') };
  for (const a of [{ type: 'editOpen', lineId: 's3' }, { type: 'editSave' }, { type: 'editConfirm' }, { type: 'editCancel' }]) await runAction(ctl, a);
  assert.deepEqual(calls, [['openEdit', 's3'], ['saveEdit'], ['confirmEdit'], ['cancelEdit']]);
});
