// E1-A: editor store — immutable state machine for the v2 editor workspace.
// createEditorStore() manages: loading, draft, selection, in-flight commands, conflict detection.
// Pure at import (no DOM, no network). R4-V2 E1.

/** Frozen empty draft sentinel. */
const NO_DRAFT = null;

/**
 * The editor's immutable store.
 *
 * State shape:
 *   status:          'loading' | 'ready' | 'applying' | 'conflict' | 'error'
 *   draft:           null | the server draft object (rev, project, canUndo, canRedo, dirty, stale, …)
 *   selected:        null | a string key identifying the selected block / inspector group
 *   inflight:        boolean — true while a command round-trip is in progress
 *   conflictMessage: null | string — set on 409; cleared on the next draftLoaded
 *   error:           null | string — set on load failure or non-409 command failure
 *
 * Rules enforced here (plan §4.3):
 *   - Only one in-flight command at a time; a second commandStarted() throws.
 *   - 409 → status='conflict', conflictMessage set, NO auto-replay.
 *   - canRestore() returns false when draft.dirty is true.
 *
 * API:
 *   get()                   → frozen state
 *   subscribe(fn) → off     → fn(state) on every change; off() removes the listener
 *   draftLoaded(draft)      → status='ready', conflict cleared
 *   draftLoadFailed(msg)    → status='error'
 *   commandStarted()        → status='applying', inflight=true (throws when already in-flight)
 *   commandDone(draft)      → status='ready', inflight=false, draft updated
 *   commandFailed({status, message}) → 409 → status='conflict'; else status='error'
 *   select(key)             → selected updated
 *   canRestore()            → false when dirty or no draft
 */
export function createEditorStore() {
  let state = Object.freeze({
    status: 'loading',
    draft: NO_DRAFT,
    selected: null,
    inflight: false,
    conflictMessage: null,
    error: null,
  });
  const listeners = new Set();

  function replace(next) {
    if (next === state) return;
    const prev = state;
    state = Object.freeze({ ...next });
    for (const fn of [...listeners]) {
      try { fn(state, prev); } catch (err) { console.error('[editor store] listener error', err); }
    }
  }

  return Object.freeze({
    get: () => state,

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    draftLoaded(draft) {
      replace({
        ...state,
        status: 'ready',
        draft: Object.freeze({ ...draft }),
        inflight: false,
        conflictMessage: null,
        error: null,
      });
    },

    draftLoadFailed(message) {
      replace({ ...state, status: 'error', error: String(message), draft: NO_DRAFT });
    },

    commandStarted() {
      if (state.inflight) throw new Error('One in-flight command is already running');
      replace({ ...state, status: 'applying', inflight: true });
    },

    commandDone(draft) {
      replace({
        ...state,
        status: 'ready',
        draft: Object.freeze({ ...draft }),
        inflight: false,
        conflictMessage: null,
        error: null,
      });
    },

    commandFailed({ status, message }) {
      if (status === 409) {
        replace({
          ...state,
          status: 'conflict',
          inflight: false,
          conflictMessage: String(message ?? 'The draft changed in another window. Reload the draft.'),
        });
      } else {
        replace({
          ...state,
          status: 'error',
          inflight: false,
          error: String(message ?? 'The command did not work. Try again.'),
        });
      }
    },

    select(key) {
      replace({ ...state, selected: key ?? null });
    },

    canRestore() {
      const { draft } = state;
      return draft !== null && !draft.dirty;
    },
  });
}
