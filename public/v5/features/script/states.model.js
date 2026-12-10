// App v5 P1B (PR B4): what the Script screen says when there is no script to show yet. Pure and immutable.
// script = the GET /api/content/:id/looks `script` field: { state: 'none'|'writing'|'failed'|'ready'|'recording', error, jobId }.
// Every state gives a title, a message and one visible button (never a dead page). 'ready' gives null: the screen shows the script.
import { STRINGS } from '../../strings/en.js';

const S = STRINGS.script.states;

export const PLANNING_TEXT = STRINGS.script.planning;

const fix = (label, action, extra = {}) => Object.freeze({ label, action, quiet: false, ...extra });

const make = (kind, text, button, extra = {}) => Object.freeze({ kind, title: text.title, message: text.message, ...extra, fix: button });

/** Plain words for a failed script: the server's reason when it gave one, else a fixed sentence. */
const reasonOf = (error) => (typeof error === 'string' && error.trim() ? error.trim() : S.failed.reasonFallback);

/** lineCount (optional): the number of lines the screen could read. A ready script with none gets a plain "no lines" state. */
export function stateModel(script, { id, lineCount }) {
  switch (script?.state) {
    case 'ready': return lineCount === 0 ? make('empty', S.empty, fix(S.empty.fix, 'retry')) : null;
    case 'none': return make('none', S.none, fix(S.none.fix, 'write'));
    case 'writing': return make('writing', S.writing, fix(S.writing.fix, 'reload', { quiet: true }));
    case 'failed': return make('failed', S.failed, fix(S.failed.fix, 'retry'), { reason: reasonOf(script.error) });
    case 'recording': return make('recording', S.recording, fix(S.recording.fix, 'edit', { href: `#/edit/${encodeURIComponent(id)}` }));
    default: return make('unknown', S.unknown, fix(S.unknown.fix, 'reload', { quiet: true }));
  }
}
