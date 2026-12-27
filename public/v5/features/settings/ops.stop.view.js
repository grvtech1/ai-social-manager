// App v5 (UI3 E1): the Stop of one job on the Jobs card. A running or waiting job either has its own Stop (a button, never on a phone), or, in the same
// place, one line that says where it is stopped, or that it cannot be. Pure: a row in, markup out (core/html.js escapes every value). What stops what: ops.stop.model.js.
import { html } from '../../core/html.js';
import { ROUTES } from '../../core/routes.js';
import { opsStop as T } from '../../strings/en.ops-stop.js';
import { fill } from './ops.text.model.js';
import { stopOf, jobName } from './ops.stop.model.js';
import { button } from './ops.view.parts.js';

const stoppedHere = (stop, stopped = []) => stop?.way === 'run' && stopped.includes(stop.id);

/** A paper reel is stopped on its own page. That page is there only when this look has it; else the words name the look that does. */
function screenWords({ screen, id }) {
  if (screen !== 'riso') return T.screens.veo;
  return Object.hasOwn(ROUTES, 'riso') && id ? html`<a href="#/riso/${encodeURIComponent(id)}">${T.screens.riso}</a>` : T.screens.risoOlder;
}

/** The line that stands where the Stop would be, or '' when the row has a button or has ended. */
export function stopLine(row, { stopped } = {}) {
  const stop = stopOf(row);
  const words = stoppedHere(stop, stopped) ? T.stopped : stop?.way === 'ends' ? T.ends : stop?.way === 'screen' ? screenWords(stop) : '';
  return words ? html`<p class="ops-stop">${words}</p>` : '';
}

/** The button that stops the run itself, or '' (the job has no stop of its own, or it was stopped a moment ago). */
export function stopButton(row, { locked, stopped } = {}) {
  const stop = stopOf(row);
  if (stop?.way !== 'run' || stoppedHere(stop, stopped)) return '';
  const label = T.runs[stop.run].button;
  return button({ act: 'act', kind: 'job-stop', key: row.id, fid: `job-stop:${row.id}`, part: 'jobs', label, aria: fill(T.aria, { button: label, type: jobName(row.type) }), locked });
}
