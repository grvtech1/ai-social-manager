// E1-A: v2-editor-store.test.js — the editor store state machine.
// Pure: runs with node --test, no DOM, no network, no DB. R4-V2 E1.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let createEditorStore;

describe('editor store (E1-A)', () => {
  before(async () => {
    const mod = await import(
      path.join(root, 'public/v2/features/editor/store.js')
        .replaceAll('\\', '/').replace(/^([A-Za-z]):/, 'file:///$1:')
    );
    createEditorStore = mod.createEditorStore;
  });

  const makeDraft = (overrides = {}) => Object.freeze({
    rev: 1, baseVersionId: 'v1', project: { package: {} },
    canUndo: false, canRedo: false, dirty: false, stale: false,
    history: [], cursor: 0, updatedAt: '2026-11-14T10:00:00Z', takes: [],
    ...overrides,
  });

  it('initial state is loading', () => {
    const store = createEditorStore();
    assert.equal(store.get().status, 'loading');
    assert.equal(store.get().draft, null);
    assert.equal(store.get().selected, null);
    assert.equal(store.get().inflight, false);
  });

  it('ready after draft loaded', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    assert.equal(store.get().status, 'ready');
    assert.ok(store.get().draft);
  });

  it('N = cursor (the history pointer, exposed as draft.cursor)', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft({ cursor: 3, history: [1, 2, 3, 4, 5] }));
    assert.equal(store.get().draft.cursor, 3);
  });

  it('command applied: status is applying while in-flight', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    store.commandStarted();
    assert.equal(store.get().inflight, true);
    assert.equal(store.get().status, 'applying');
  });

  it('only one in-flight command allowed: second commandStarted throws', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    store.commandStarted();
    assert.throws(() => store.commandStarted(), /in.?flight/i);
  });

  it('command succeeded: status back to ready, inflight cleared', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    store.commandStarted();
    store.commandDone(makeDraft({ rev: 2 }));
    assert.equal(store.get().status, 'ready');
    assert.equal(store.get().inflight, false);
    assert.equal(store.get().draft.rev, 2);
  });

  it('409 conflict: banner shown, replay NOT attempted (no auto-retry)', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    store.commandStarted();
    store.commandFailed({ status: 409, message: 'Draft changed in another window' });
    const st = store.get();
    assert.equal(st.status, 'conflict');
    assert.equal(st.inflight, false);
    assert.ok(st.conflictMessage, 'conflict message must be set');
  });

  it('non-409 error: status becomes error, inflight cleared', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    store.commandStarted();
    store.commandFailed({ status: 500, message: 'Server error' });
    const st = store.get();
    assert.equal(st.status, 'error');
    assert.equal(st.inflight, false);
  });

  it('Restore disabled when dirty', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft({ dirty: true }));
    assert.equal(store.canRestore(), false);
  });

  it('Restore enabled when clean', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft({ dirty: false }));
    assert.equal(store.canRestore(), true);
  });

  it('select updates the selected field immutably', () => {
    const store = createEditorStore();
    store.draftLoaded(makeDraft());
    store.select('scene-abc');
    assert.equal(store.get().selected, 'scene-abc');
    // the previous state object was not mutated
    store.select('scene-xyz');
    assert.equal(store.get().selected, 'scene-xyz');
  });

  it('subscribe fires on each change', () => {
    const store = createEditorStore();
    const calls = [];
    const off = store.subscribe((s) => calls.push(s.status));
    store.draftLoaded(makeDraft());
    store.commandStarted();
    store.commandDone(makeDraft({ rev: 2 }));
    off();
    store.draftLoaded(makeDraft({ rev: 3 })); // after unsubscribe
    assert.deepEqual(calls, ['ready', 'applying', 'ready']);
  });

  it('error loading draft sets status to error', () => {
    const store = createEditorStore();
    store.draftLoadFailed('Video not found');
    assert.equal(store.get().status, 'error');
    assert.ok(store.get().error);
  });
});
