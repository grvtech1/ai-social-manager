// Phase 2: Step-flow HTML generators for the Episode detail page.
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// One section per step: voice → pick → timing → stills → render.
// No inline styles or handlers (CSP). data-action buttons; one delegated listener in route.
// All text in simple English. 44 px touch targets; works at 390 px.

import { STRINGS } from '../../strings/en.js';
import { statusBadge, stepState } from './status-badge.js';
import { takesHtml } from './takes.view.js';
import { stillsHtml } from './stills.view.js';
import { fromScript, fromScriptHtml } from './from-script.view.js';
import { videoPlayerHtml, renderProgressHtml, gateResultHtml } from './video.view.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const laptopHint = `<p class="se-phone-hint">Manage this step on the laptop.</p>`;
const DONE_STATES = new Set(['done', 'accepted']);
const ACTIVE_STATES = new Set(['queued', 'running']);
const FINISHED_STATES = new Set(['done', 'accepted', 'failed', 'cancelled']);

/** Build a map of kind → latest non-superseded step from the steps array. */
export function stepsByKind(steps) {
  const out = {};
  for (const s of steps ?? []) {
    if (s.status === 'superseded') continue;
    const ex = out[s.kind];
    if (!ex || s.created_at > ex.created_at) out[s.kind] = s;
  }
  return out;
}

// ---- Voice ---------------------------------------------------------------

/**
 * @param {object}       opts
 * @param {object|null}  opts.voiceStep  - latest voice step, or null
 * @param {boolean}      opts.laptop
 * @param {string|null}  opts.activeRunId - ID of an active run (stored in route state; for Cancel)
 * @param {boolean}      opts.early - made from a script, and its first pictures are not there yet: no voice yet
 */
export function voiceSectionHtml({ voiceStep, laptop, activeRunId = null, early = false }) {
  const status = voiceStep?.status ?? 'waiting';
  const isActive = ACTIVE_STATES.has(status);
  const isDone = DONE_STATES.has(status);

  let body;
  if (!laptop) {
    body = laptopHint;
  } else if (isActive) {
    const runIdAttr = activeRunId ? `data-run-id="${esc(activeRunId)}"` : '';
    body = `
<p class="se-step-progress">Voice run in progress…</p>
<button class="btn btn-quiet" data-action="cancel-voice" ${runIdAttr}
  aria-label="Cancel the voice run">Cancel</button>`;
  } else if (early) {
    body = `<p class="se-step-hint">${esc(STRINGS.series.fromScript.voiceLater)}</p>`;
  } else if (isDone) {
    body = `<p class="se-step-done">Voice takes are ready. Move on to Takes.</p>`;
  } else {
    body = `
<div class="se-voice-actions">
  <button class="btn btn-primary" data-action="voice-kaggle"
    aria-label="Start voice run on Kaggle">
    Start voice run on Kaggle
  </button>
  <button class="btn btn-quiet" data-action="voice-local"
    aria-label="Use takes already on this PC">
    Use takes already on this PC
  </button>
</div>
<div class="se-voice-local-form" hidden>
  <label class="se-voice-local-label" for="se-voice-rundir">Run folder name:</label>
  <input id="se-voice-rundir" class="input" type="text"
    placeholder="e.g. ep12-20261204-abc" autocomplete="off" spellcheck="false" />
  <button class="btn btn-primary" data-action="voice-local-submit"
    aria-label="Register local voice run">Use this folder</button>
</div>`;
  }

  return `
<section class="se-step-section" data-step="voice" aria-label="Voice">
  <h2 class="se-step__heading">Voice ${statusBadge(stepState(status, body))}</h2>
  ${voiceStep?.stale ? `<p class="se-step-stale">This step is out of date.</p>` : ''}
  ${body}
</section>`;
}

// ---- Voice dialog container (the dialog element itself is built in the route) -----------

export function voiceDialogContainerHtml() {
  return `<div class="se-voice-dialog-host" data-voice-dialog-host></div>`;
}

// ---- Pick ----------------------------------------------------------------

/**
 * @param {object}       opts
 * @param {object|null}  opts.pickStep    - latest pick step, or null
 * @param {object|null}  opts.voiceStep   - needed to check if voice is done
 * @param {Array}        opts.takes       - takes data (from GET /steps/:id/takes), or null
 * @param {object}       opts.overrides   - { unitId: seed }
 * @param {boolean}      opts.laptop
 */
export function pickSectionHtml({ pickStep, voiceStep, takes, overrides = {}, laptop }) {
  const voiceDone = voiceStep && DONE_STATES.has(voiceStep.status);
  const status = pickStep?.status ?? 'waiting';
  const isActive = ACTIVE_STATES.has(status);
  const isDone = DONE_STATES.has(status);

  let body;
  if (!laptop) {
    body = `${takes?.length ? takesHtml({ takes, pickStepId: pickStep?.id, overrides, laptop: false }) : ''}${laptopHint}`;
  } else if (isActive) {
    body = `<p class="se-step-progress">Picking takes…</p>`;
  } else if (isDone && takes?.length) {
    body = takesHtml({ takes, pickStepId: pickStep.id, overrides, laptop: true });
  } else if (isDone && !takes) {
    body = `<p class="se-step-progress">Pick done. Loading takes…</p>`;
  } else if (voiceDone) {
    body = `
<button class="btn btn-primary" data-action="pick-takes"
  aria-label="Pick takes">Pick takes</button>`;
  } else {
    body = `<p class="se-step-hint">Complete the Voice step first.</p>`;
  }

  return `
<section class="se-step-section" data-step="pick" aria-label="Takes">
  <h2 class="se-step__heading">Takes ${statusBadge(stepState(status, body))}</h2>
  ${pickStep?.stale ? `<p class="se-step-stale">This step is out of date.</p>` : ''}
  ${body}
</section>`;
}

// ---- Timing --------------------------------------------------------------

/**
 * @param {object}       opts
 * @param {object|null}  opts.timelineStep
 * @param {object|null}  opts.pickStep     - needed to check prerequisite
 * @param {boolean}      opts.laptop
 */
export function timingSectionHtml({ timelineStep, pickStep, laptop }) {
  const pickAccepted = pickStep?.status === 'accepted';
  const status = timelineStep?.status ?? 'waiting';
  const isActive = ACTIVE_STATES.has(status);
  const isDone = DONE_STATES.has(status);

  const readcheck = (() => {
    if (!timelineStep?.result_json) return null;
    try { return JSON.parse(timelineStep.result_json)?.readcheck ?? null; } catch { return null; }
  })();

  let body;
  if (!laptop) {
    body = laptopHint;
  } else if (isActive) {
    body = `<p class="se-step-progress">Building timing…</p>`;
  } else if (isDone) {
    const rcOk = readcheck?.ok;
    const rcTotal = readcheck?.total ?? 0;
    const rcSummary = rcOk === true
      ? `<p class="se-readcheck-ok">Read check: ${esc(String(rcTotal))} of ${esc(String(rcTotal))} OK</p>`
      : rcOk === false
        ? (rcTotal === 0 ? `<p class="se-readcheck-unknown">Read check: no titles to check.</p>` : `<p class="se-readcheck-fail">Read check found problems.</p>`)
        : `<p class="se-readcheck-unknown">Read check: not checked yet.</p>`;
    // A new pick puts the timing out of date: it must be possible to build it again.
    body = `${rcSummary}
<button class="btn btn-quiet" data-action="build-timeline"
  aria-label="Build timing again">Build timing again</button>`;
  } else if (pickAccepted) {
    body = `
<button class="btn btn-primary" data-action="build-timeline"
  aria-label="Build timing">Build timing</button>`;
  } else {
    body = `<p class="se-step-hint">Accept the Takes step first.</p>`;
  }

  return `
<section class="se-step-section" data-step="timing" aria-label="Timing">
  <h2 class="se-step__heading">Timing ${statusBadge(stepState(status, body))}</h2>
  ${timelineStep?.stale ? `<p class="se-step-stale">This step is out of date.</p>` : ''}
  ${body}
</section>`;
}

// ---- Stills --------------------------------------------------------------

/**
 * @param {object}       opts
 * @param {object|null}  opts.stillsStep
 * @param {object|null}  opts.timelineStep
 * @param {boolean}      opts.laptop
 */
export function stillsSectionHtml({ stillsStep, timelineStep, laptop }) {
  const status = stillsStep?.status ?? 'waiting';
  const isActive = ACTIVE_STATES.has(status);

  let body;
  if (!laptop) {
    body = `${stillsHtml({ stillsStep, timelineStep, laptop: false })}`;
  } else if (isActive) {
    body = stillsHtml({ stillsStep, timelineStep, laptop: true });
  } else {
    body = stillsHtml({ stillsStep, timelineStep, laptop: true });
  }

  return `
<section class="se-step-section" data-step="stills" aria-label="Stills">
  <h2 class="se-step__heading">Stills ${statusBadge(stepState(status, body))}</h2>
  ${body}
</section>`;
}

// ---- Render --------------------------------------------------------------

/**
 * @param {object}       opts
 * @param {object|null}  opts.renderStep
 * @param {object|null}  opts.gateStep
 * @param {object|null}  opts.stillsStep   - needed to check prerequisite and find voiceDir
 * @param {string}       opts.episodeTitle
 * @param {boolean}      opts.laptop
 */
export function renderSectionHtml({ renderStep, gateStep, stillsStep, episodeTitle, laptop }) {
  const stillsAccepted = stillsStep?.status === 'accepted';
  const status = renderStep?.status ?? 'waiting';
  const isActive = ACTIVE_STATES.has(status);
  const isDone = DONE_STATES.has(status);

  // Only the quality check of THIS render counts (the newest gate step can belong to an older render).
  const ownGate = gateStep && renderStep && gateStep.parent_id === renderStep.id ? gateStep : null;
  const gateResult = (() => {
    if (!ownGate?.result_json || ACTIVE_STATES.has(ownGate.status)) return null;
    try { return JSON.parse(ownGate.result_json); } catch { return null; }
  })();

  let body;
  if (!laptop) {
    if (isDone && renderStep?.id) {
      body = videoPlayerHtml({ stepId: renderStep.id, episodeTitle });
    } else {
      body = laptopHint;
    }
  } else if (isActive && renderStep?.id) {
    const progress = (() => {
      if (!renderStep.result_json) return null;
      try { return JSON.parse(renderStep.result_json)?.progress ?? null; } catch { return null; }
    })();
    body = renderProgressHtml({ stepId: renderStep.id, progress });
  } else if (isDone && renderStep?.id) {
    const gates = gateResult
      ? gateResultHtml({ gates: gateResult.gates ?? {}, allOk: gateResult.allOk ?? false, failed: gateResult.failed ?? [] })
        + (gateResult.allOk && gateResult.placedRel ? `<p class="se-step-done">The video is saved in the reel folder and ready to file.</p>` : '')
        + (gateResult.supersededRel ? `<p class="se-step-hint">The older video there was kept as ${esc(gateResult.supersededRel)}.</p>` : '')
        + (gateResult.placeError ? `<p class="se-readcheck-fail">Checks passed, but the video could not be saved to the reel folder: ${esc(gateResult.placeError)} Close any app that has the older video open, then render again.</p>` : '')
      : ownGate && FINISHED_STATES.has(ownGate.status)
        ? `<p class="se-readcheck-fail">The quality check could not run${ownGate.error ? `: ${esc(ownGate.error)}` : '.'} Render again to retry.</p>`
        : `<p class="se-step-progress">Quality check running…</p>`;
    const again = `
<button class="btn btn-quiet" data-action="render-video"
  aria-label="Render again">Render again</button>`;
    body = `${videoPlayerHtml({ stepId: renderStep.id, episodeTitle })}${gates}${again}`;
  } else if (stillsAccepted) {
    body = `
<button class="btn btn-primary" data-action="render-video"
  aria-label="Render video">Render video</button>`;
  } else {
    body = `<p class="se-step-hint">Accept the Stills step first.</p>`;
  }

  return `
<section class="se-step-section" data-step="render" aria-label="Render">
  <h2 class="se-step__heading">Video ${statusBadge(stepState(status, body))}</h2>
  ${renderStep?.stale ? `<p class="se-step-stale">This step is out of date.</p>` : ''}
  ${body}
</section>`;
}

// ---- Full step flow ------------------------------------------------------

/**
 * Render all step sections in order.
 *
 * @param {object}  opts
 * @param {object}  opts.byKind       - { voice, pick, timeline, stills, render, gate } step objects
 * @param {Array}   opts.takes        - loaded takes data for the pick step, or null
 * @param {object}  opts.overrides    - { unitId: seed }
 * @param {string}  opts.episodeTitle
 * @param {boolean} opts.laptop
 * @param {string}  opts.activeRunId  - voice run ID currently being polled
 */
export function stepFlowHtml({ byKind, takes, overrides = {}, episodeTitle, laptop, activeRunId = null }) {
  // stills with guessed timing (made from a script) are only looked at: for the steps after the voice there are no pictures yet
  const guessed = Boolean(fromScript(byKind.stills));
  const early = guessed && !byKind.voice && byKind.stills.status !== 'done';
  const stillsStep = guessed ? null : byKind.stills ?? null;
  return `
<div class="se-step-flow" data-step-flow>
  ${fromScriptHtml(byKind.stills)}
  ${voiceSectionHtml({ voiceStep: byKind.voice ?? null, laptop, activeRunId, early })}
  ${voiceDialogContainerHtml()}
  ${early ? '' : `${pickSectionHtml({ pickStep: byKind.pick ?? null, voiceStep: byKind.voice ?? null, takes, overrides, laptop })}
  ${timingSectionHtml({ timelineStep: byKind.timeline ?? null, pickStep: byKind.pick ?? null, laptop })}
  ${stillsSectionHtml({ stillsStep, timelineStep: byKind.timeline ?? null, laptop })}
  ${renderSectionHtml({ renderStep: byKind.render ?? null, gateStep: byKind.gate ?? null, stillsStep, episodeTitle, laptop })}`}
</div>`;
}
