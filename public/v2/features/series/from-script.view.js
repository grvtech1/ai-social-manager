// The first section of an episode made from a video's script ("Riso reel" on the video page): what is being done, then one picture per
// line with guessed timing. It is a look, not a step to accept: the real stills come after the voice.
import { STRINGS } from '../../strings/en.js';
import { statusBadge } from './status-badge.js';

const T = STRINGS.series.fromScript;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = (text, n) => text.replace('{n}', String(n));

/** The notes of a stills step made from a script, or null for any other step. */
export function fromScript(step) {
  try {
    const notes = JSON.parse(step?.result_json ?? 'null');
    return notes?.estimated === true ? notes : null;
  } catch {
    return null;
  }
}

function sheet(step, notes) {
  const n = Number(notes.count) || 0;
  return `<p class="se-stills-stale">${esc(T.guess)}</p>
  <div class="se-sheet">
    <img class="se-sheet-img" src="/api/riso/steps/${esc(step.id)}/sheet.jpg" alt="${esc(say(T.pictures, n))}" />
    <p class="se-sheet-caption">${esc(say(T.pictures, n))}</p>
  </div>
  ${notes.someEmpty ? `<p class="se-step-hint">${esc(T.empty)}</p>` : ''}`;
}

function body(step, notes) {
  if (['done', 'accepted'].includes(step.status)) return sheet(step, notes);
  if (step.status === 'queued') return `<p class="se-step-progress">${esc(T.queued)}</p><p class="se-step-hint">${esc(T.wait)}</p>`;
  if (step.status === 'running') return `<p class="se-step-progress">${esc(T.phases[notes.phase] ?? T.phases.script)}</p><p class="se-step-hint">${esc(T.wait)}</p>`;
  return `<p class="se-readcheck-fail">${esc(step.error ? `${T.failed} ${step.error}` : T.failed)}</p><p class="se-step-hint">${esc(T.again)}</p>`;
}

/** The section's HTML; '' when the stills step was not made from a script. */
export function fromScriptHtml(step) {
  const notes = fromScript(step);
  if (!notes) return '';
  return `
<section class="se-step-section" data-step="from-script" aria-label="${esc(T.heading)}">
  <h2 class="se-step__heading">${esc(T.heading)} ${statusBadge(step.status)}</h2>
  ${body(step, notes)}
  <p class="se-step-links"><a class="btn" href="#/videos/${encodeURIComponent(notes.contentId)}">${esc(T.video)}</a></p>
</section>`;
}
