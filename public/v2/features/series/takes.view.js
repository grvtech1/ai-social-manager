// Phase 5: Takes review view — table per line, audio players, MISSING flow, overrides.
// No inline styles or handlers (CSP). 44 px min touch targets. Works at 390 px.
// All text in simple English.

const { html } = window.__v2;

/**
 * Render the takes review section for an episode.
 *
 * @param {object}   opts
 * @param {Array}    opts.takes          - takes from GET /api/riso/steps/:id/takes
 * @param {Array}    opts.missing        - unitIds with no satisfying take
 * @param {object}   opts.pickStep       - the latest pick step
 * @param {string}   opts.episodeId
 * @param {object}   opts.overrides      - { unitId: seed } owner choices (component state)
 * @param {function} opts.onOverride     - called with { unitId, seed }
 * @param {function} opts.onPickAgain    - called with { overrides } to re-run pick
 * @param {function} opts.onUseNarration - called to accept the pick step
 */
export function TakesView({
  takes, missing, pickStep, episodeId, overrides = {}, onOverride, onPickAgain, onUseNarration,
}) {
  const isRunning = pickStep?.status === 'running' || pickStep?.status === 'queued';
  const isDone = pickStep?.status === 'done' || pickStep?.status === 'accepted';
  const isAccepted = pickStep?.status === 'accepted';

  // "Use this narration" is disabled while any MISSING line has no override
  const unresolved = missing.filter((uid) => overrides[uid] == null);
  const canUse = isDone && unresolved.length === 0;

  return html`
    <section class="takes-view" aria-label="Takes review">
      <h2 class="section-title">Takes</h2>

      ${pickStep ? html`
        <div class="takes-meta">
          <span class="takes-run">${takes.length} lines</span>
          ${missing.length > 0
            ? html`<span class="takes-missing" role="alert">${missing.length} ${missing.length === 1 ? 'line' : 'lines'} need your choice</span>`
            : html`<span class="takes-ok">All lines heard correctly</span>`
          }
        </div>
      ` : ''}

      ${isRunning ? html`
        <div class="takes-loading" role="status">
          <span class="spinner" aria-hidden="true"></span>
          Picking takes…
        </div>
      ` : ''}

      ${isDone && takes.length > 0 ? html`
        <div class="takes-table" role="table" aria-label="Takes per line">
          <div class="takes-header" role="row">
            <span role="columnheader">Line</span>
            <span role="columnheader">Picked</span>
            <span role="columnheader">Heard text</span>
            <span role="columnheader">Match</span>
            <span role="columnheader">Must-hear</span>
            <span role="columnheader">Play</span>
          </div>
          ${takes.map((unit) => _renderUnitRow(unit, pickStep, overrides, onOverride))}
        </div>
      ` : ''}

      <div class="takes-actions">
        <button
          class="btn btn-secondary"
          ?disabled=${isRunning}
          @click=${() => onPickAgain({ overrides })}
          aria-label="Pick again with my choices"
        >
          Pick again with my choices
        </button>
        <button
          class="btn btn-primary"
          ?disabled=${!canUse || isAccepted}
          @click=${onUseNarration}
          aria-label="${isAccepted ? 'Narration accepted' : unresolved.length > 0 ? `${unresolved.length} lines still need a choice` : 'Use this narration'}"
          title="${unresolved.length > 0 ? `Choose a take for: ${unresolved.join(', ')}` : ''}"
        >
          ${isAccepted ? 'Narration accepted' : 'Use this narration'}
        </button>
      </div>
    </section>
  `;
}

function _renderUnitRow(unit, pickStep, overrides, onOverride) {
  const override = overrides[unit.unitId];
  const effectiveSeed = override ?? unit.pickedSeed;
  const picked = unit.takes.find((t) => t.seed === effectiveSeed) ?? unit.takes[0];
  const isMissing = unit.missing && override == null;

  return html`
    <div class="takes-row ${isMissing ? 'takes-row--missing' : ''}" role="row">
      <span role="cell" class="takes-unit" title="${unit.unitId}">${unit.unitId}</span>
      <span role="cell" class="takes-seed">s${effectiveSeed}</span>
      <span role="cell" class="takes-heard">${picked?.heard ?? '—'}</span>
      <span role="cell" class="takes-score">${picked ? (picked.score * 100).toFixed(0) + '%' : '—'}</span>
      <span role="cell" class="takes-must ${isMissing ? 'takes-must--bad' : ''}">
        ${isMissing ? 'MISSING' : 'ok'}
      </span>
      <span role="cell" class="takes-play">
        <audio controls src="/api/riso/steps/${pickStep.id}/audio/v_${unit.unitId}_s${effectiveSeed}.wav" class="takes-audio" preload="none" aria-label="Play take s${effectiveSeed}"></audio>
      </span>
      ${isMissing ? html`
        <div class="takes-override-row" role="row">
          <span role="cell" class="takes-override-label">Choose a take for this line:</span>
          <span role="cell" class="takes-override-options">
            ${unit.takes.map((t) => html`
              <label class="takes-option-label">
                <input
                  type="radio"
                  name="override-${unit.unitId}"
                  value="${t.seed}"
                  ?checked=${override === t.seed}
                  @change=${(e) => { if (e.target.checked) onOverride({ unitId: unit.unitId, seed: t.seed }); }}
                />
                s${t.seed}
                <audio controls src="/api/riso/steps/${pickStep.id}/audio/v_${unit.unitId}_s${t.seed}.wav" preload="none" aria-label="s${t.seed}"></audio>
              </label>
            `)}
          </span>
        </div>
      ` : ''}
    </div>
  `;
}
