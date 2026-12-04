// Phase 5: Takes review view — HTML string generator.
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// No inline styles or handlers (CSP). 44 px min touch targets. Works at 390 px.
// All text in simple English. Use data-action attributes; one delegated listener in route.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Render the takes review section for a pick step.
 *
 * @param {object}  opts
 * @param {Array}   opts.takes        - takes from GET /api/riso/steps/:id/takes
 * @param {string}  opts.pickStepId   - step ID used to build audio URLs
 * @param {object}  opts.overrides    - { unitId: seed } owner choices (component state)
 * @param {boolean} opts.laptop       - false on phone: hides write buttons
 */
export function takesHtml({ takes = [], pickStepId, overrides = {}, laptop = true }) {
  const rows = takes.map((unit) => unitRowHtml(unit, pickStepId, overrides)).join('');
  const missing = takes.filter((u) => u.missing && overrides[u.unitId] == null);
  const canUse = missing.length === 0;

  const actions = laptop ? `
<div class="se-takes-actions">
  <button class="btn btn-quiet" data-action="pick-again" aria-label="Pick again with my choices">
    Pick again
  </button>
  <button class="btn btn-primary" data-action="accept-pick"
    ${canUse ? '' : 'disabled aria-disabled="true"'}
    aria-label="${canUse ? 'Use this narration' : `${missing.length} line${missing.length === 1 ? '' : 's'} still need a choice`}">
    Use this narration
  </button>
</div>` : `<p class="se-phone-hint">Manage takes on the laptop.</p>`;

  const missingBanner = missing.length > 0 ? `
<div class="se-takes-warn" role="alert" aria-live="polite">
  ${esc(missing.length)} ${missing.length === 1 ? 'line needs' : 'lines need'} your choice before you can accept.
</div>` : '';

  return `
<section class="se-takes" aria-label="Takes review">
  <h2 class="se-step__heading">Takes</h2>
  ${missingBanner}
  ${rows ? `<div class="se-takes-table" role="table" aria-label="Takes per line">
    <div class="se-takes-thead" role="row">
      <span role="columnheader">Line</span>
      <span role="columnheader">Seed</span>
      <span role="columnheader">Heard</span>
      <span role="columnheader">Score</span>
      <span role="columnheader">Must-hear</span>
      <span role="columnheader">Play</span>
    </div>
    ${rows}
  </div>` : ''}
  ${actions}
</section>`;
}

function unitRowHtml(unit, pickStepId, overrides) {
  const override = overrides[unit.unitId];
  const effectiveSeed = override ?? unit.pickedSeed;
  const picked = unit.takes.find((t) => t.seed === effectiveSeed) ?? unit.takes[0];
  const isMissing = unit.missing && override == null;
  const audioSrc = `/api/riso/steps/${esc(pickStepId)}/audio/v_${esc(unit.unitId)}_s${esc(String(effectiveSeed))}.wav`;

  const overrideOptions = isMissing ? `
<div class="se-takes-override" role="row">
  <span role="cell" class="se-takes-override-label">Choose a take:</span>
  <span role="cell" class="se-takes-override-opts">
    ${unit.takes.map((t) => overrideOptionHtml(t, unit.unitId, pickStepId, override)).join('')}
  </span>
</div>` : '';

  return `
<div class="se-takes-row${isMissing ? ' se-takes-row--missing' : ''}" role="row">
  <span role="cell" class="se-takes-unit" title="${esc(unit.unitId)}">${esc(unit.unitId)}</span>
  <span role="cell" class="se-takes-seed">s${esc(String(effectiveSeed))}</span>
  <span role="cell" class="se-takes-heard">${esc(picked?.heard ?? '—')}</span>
  <span role="cell" class="se-takes-score">${picked ? (picked.score * 100).toFixed(0) + '%' : '—'}</span>
  <span role="cell" class="se-takes-must${isMissing ? ' se-takes-must--bad' : ''}">${isMissing ? 'MISSING' : 'ok'}</span>
  <span role="cell" class="se-takes-play">
    <audio controls src="${audioSrc}" class="se-takes-audio" preload="none"
      aria-label="Play take s${esc(String(effectiveSeed))} for ${esc(unit.unitId)}"></audio>
  </span>
</div>
${overrideOptions}`;
}

function overrideOptionHtml(take, unitId, pickStepId, currentOverride) {
  const audioSrc = `/api/riso/steps/${esc(pickStepId)}/audio/v_${esc(unitId)}_s${esc(String(take.seed))}.wav`;
  const checked = currentOverride === take.seed ? 'checked' : '';
  return `
<label class="se-takes-opt-label">
  <input type="radio" name="override-${esc(unitId)}" value="${esc(String(take.seed))}"
    data-action="override-take"
    data-unit-id="${esc(unitId)}"
    data-seed="${esc(String(take.seed))}"
    ${checked} />
  s${esc(String(take.seed))}
  <audio controls src="${audioSrc}" preload="none" aria-label="s${esc(String(take.seed))}"></audio>
</label>`;
}
