// Phase 4: Stills view — HTML string generator.
// No inline styles or handlers (CSP). 44 px min touch targets. Works at 390 px.
// All text in simple English. Use data-action attributes; one delegated listener in route.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Render the stills section for an episode page.
 *
 * @param {object}       opts
 * @param {object|null}  opts.stillsStep   - the latest stills step, or null
 * @param {object|null}  opts.timelineStep - the latest timeline step (done/accepted), or null
 * @param {boolean}      opts.laptop       - false on phone: hides write buttons
 */
export function stillsHtml({ stillsStep, timelineStep, laptop = true }) {
  const result = safeJson(stillsStep?.result_json);
  const sheetRel = result?.sheetRel;
  const count = result?.count ?? 0;
  const isStale = stillsStep?.stale === true;
  const stageChanged = _isStageChanged(stillsStep, result);

  const isRunning = stillsStep?.status === 'running' || stillsStep?.status === 'queued';
  const isDone = stillsStep?.status === 'done' || stillsStep?.status === 'accepted';
  const isAccepted = stillsStep?.status === 'accepted';
  const hasTimeline = timelineStep && ['done', 'accepted'].includes(timelineStep?.status);

  const readcheck = safeJson(timelineStep?.result_json)?.readcheck ?? null;
  const readcheckOk = readcheck?.ok ?? null;
  const readcheckTotal = readcheck?.total ?? 0;

  const timelineSection = hasTimeline
    ? `<div class="se-readcheck-row">
  <span class="se-readcheck-label">Read check:</span>
  ${readcheckOk === true
    ? `<span class="se-readcheck-ok">${readcheckTotal} of ${readcheckTotal} OK</span>`
    : readcheckOk === false
      ? (readcheckTotal === 0 ? `<span class="se-readcheck-unknown">No titles to check</span>` : `<span class="se-readcheck-fail">Problems found</span>`)
      : `<span class="se-readcheck-unknown">Not checked yet</span>`
  }
</div>`
    : `<p class="se-stills-hint">Build the timeline first to see stills.</p>`;

  const staleWarning = (isStale || stageChanged) ? `
<div class="se-stills-stale">
  ${isStale
    ? 'Built from an older narration. Accept a new pick and make stills again.'
    : 'Scenes changed after this sheet was made. Make stills again.'}
</div>` : '';

  const progressSection = isRunning ? `
<div class="se-stills-loading">
  Capturing stills…
</div>` : '';

  const sheetSection = isDone && sheetRel ? `
<div class="se-sheet">
  <img class="se-sheet-img"
    src="/api/riso/steps/${esc(stillsStep.id)}/sheet.jpg"
    alt="Contact sheet: ${esc(String(count))} stills"
    loading="lazy" />
  <p class="se-sheet-caption">${esc(String(count))} stills</p>
</div>` : '';

  const noteSection = isDone && laptop ? `
<div class="se-stills-note-row">
  <label class="se-note-label" for="se-stills-note">Note for Claude (optional, max 2000 chars):</label>
  <textarea id="se-stills-note" class="se-note-textarea"
    placeholder="e.g. line 9: the label is cut off"
    maxlength="2000" rows="3"></textarea>
</div>` : '';

  const laptopOnly = !laptop ? `<p class="se-phone-hint">Manage stills on the laptop.</p>` : '';

  const actions = laptop ? `
<div class="se-stills-actions">
  <button class="btn ${hasTimeline && !isDone && !isRunning ? 'btn-primary' : 'btn-quiet'}" data-action="make-stills"
    ${!hasTimeline || isRunning ? 'disabled aria-disabled="true"' : ''}
    aria-label="Make stills${isDone ? ' again' : ''}">
    ${isDone ? 'Make stills again' : 'Make stills'}
  </button>
  ${isDone ? `
  <button class="btn btn-quiet" data-action="send-note"
    aria-label="Send note to Claude">
    Send note to Claude
  </button>
  <button class="btn btn-primary" data-action="accept-stills"
    ${isAccepted || stageChanged ? 'disabled aria-disabled="true"' : ''}
    aria-label="${isAccepted ? 'Stills accepted' : 'Stills look right'}">
    ${isAccepted ? 'Stills accepted' : 'Stills look right'}
  </button>` : ''}
</div>` : laptopOnly;

  return `
<section class="se-stills" aria-label="Timing and stills">
  ${timelineSection}
  ${staleWarning}
  ${progressSection}
  ${sheetSection}
  ${noteSection}
  ${actions}
</section>`;
}

function safeJson(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function _isStageChanged(step, result) {
  if (!step || !result) return false;
  return Boolean(result.stageChanged);
}
