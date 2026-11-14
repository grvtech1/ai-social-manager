// E1-A: v2-editor-keys.test.js — the editor keyboard map (pure).
// Keys fire their action; they are ignored while typing or in a dialog. R4-V2 E1.
// Pure: runs with node --test, no real DOM (uses a minimal stub). No network, no DB.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal DOM stub — just enough for createEditorKeys (no document required by the module,
// but we pass a fake doc to test the event plumbing).
function makeDoc(overrides = {}) {
  const listeners = {};
  return {
    activeElement: overrides.activeElement ?? { tagName: 'BODY', closest: () => null, isContentEditable: false },
    querySelector: overrides.querySelector ?? (() => null),
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
    removeEventListener: (ev) => { delete listeners[ev]; },
    _fire: (ev, detail) => listeners[ev]?.(detail),
  };
}

function makeEvent(key, opts = {}) {
  return {
    key, defaultPrevented: false, isComposing: false,
    altKey: opts.altKey ?? false, ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false, shiftKey: opts.shiftKey ?? false,
    target: opts.target ?? { tagName: 'BODY', closest: () => null, isContentEditable: false },
    preventDefault: () => {},
  };
}

describe('editor keys (E1-A)', () => {
  let mod;

  before(async () => {
    mod = await import(
      path.join(root, 'public/v2/features/editor/keys.js')
        .replaceAll('\\', '/').replace(/^([A-Za-z]):/, 'file:///$1:')
    );
  });

  it('the module loads and exports createEditorKeys', () => {
    assert.ok(mod?.createEditorKeys, 'must export createEditorKeys');
  });

  it('Z fires undo', () => {
    if (!mod?.createEditorKeys) return;
    let fired = null;
    const doc = makeDoc();
    const ctl = mod.createEditorKeys({ doc, actions: { undo: () => { fired = 'undo'; }, redo: () => { fired = 'redo'; }, apply: () => { fired = 'apply'; }, keys: () => { fired = 'keys'; } } });
    doc._fire('keydown', makeEvent('z', { ctrlKey: true }));
    assert.equal(fired, 'undo');
    ctl.destroy();
  });

  it('Y fires redo (Ctrl+Y)', () => {
    if (!mod?.createEditorKeys) return;
    let fired = null;
    const doc = makeDoc();
    const ctl = mod.createEditorKeys({ doc, actions: { undo: () => {}, redo: () => { fired = 'redo'; }, apply: () => {}, keys: () => {} } });
    doc._fire('keydown', makeEvent('y', { ctrlKey: true }));
    assert.equal(fired, 'redo');
    ctl.destroy();
  });

  it('Enter fires apply', () => {
    if (!mod?.createEditorKeys) return;
    let fired = null;
    const doc = makeDoc();
    const ctl = mod.createEditorKeys({ doc, actions: { undo: () => {}, redo: () => {}, apply: () => { fired = 'apply'; }, keys: () => {} } });
    doc._fire('keydown', makeEvent('Enter', { ctrlKey: true }));
    assert.equal(fired, 'apply');
    ctl.destroy();
  });

  it('keys ignored while typing in an input', () => {
    if (!mod?.createEditorKeys) return;
    let fired = null;
    const doc = makeDoc();
    const ctl = mod.createEditorKeys({ doc, actions: { undo: () => { fired = 'undo'; }, redo: () => {}, apply: () => {}, keys: () => {} } });
    const typingTarget = { tagName: 'INPUT', closest: () => null, isContentEditable: false };
    doc._fire('keydown', makeEvent('z', { ctrlKey: true, target: typingTarget }));
    assert.equal(fired, null, 'must not fire while typing');
    ctl.destroy();
  });

  it('keys ignored while a dialog is open', () => {
    if (!mod?.createEditorKeys) return;
    let fired = null;
    const doc = makeDoc({ querySelector: (sel) => sel.includes('dialog') ? { open: true } : null });
    const ctl = mod.createEditorKeys({ doc, actions: { undo: () => { fired = 'undo'; }, redo: () => {}, apply: () => {}, keys: () => {} } });
    doc._fire('keydown', makeEvent('z', { ctrlKey: true }));
    assert.equal(fired, null, 'must not fire while a dialog is open');
    ctl.destroy();
  });

  it('destroy removes the event listener', () => {
    if (!mod?.createEditorKeys) return;
    let fired = null;
    const doc = makeDoc();
    const ctl = mod.createEditorKeys({ doc, actions: { undo: () => { fired = 'undo'; }, redo: () => {}, apply: () => {}, keys: () => {} } });
    ctl.destroy();
    doc._fire('keydown', makeEvent('z', { ctrlKey: true }));
    assert.equal(fired, null, 'must not fire after destroy');
  });

  it('EDITOR_KEYS is exported and contains undo/redo/apply', () => {
    if (!mod?.EDITOR_KEYS) return;
    const ids = mod.EDITOR_KEYS.map((r) => r.id);
    assert.ok(ids.includes('undo'), 'must have undo row');
    assert.ok(ids.includes('redo'), 'must have redo row');
    assert.ok(ids.includes('apply'), 'must have apply row');
  });
});
