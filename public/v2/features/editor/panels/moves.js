// E1-C: panels/moves.js — the Moves panel (separate from draft commands; plan §8.3 point 1).
// Moves have their own save ("Save moves (N)"); Apply counts draft commands only.
// On the phone: read-only — api-editor-delivery.js:9 blocks moves/save and moves/approve on phone.
// No inline style; no unescaped data via innerHTML. R4-V2 E1.
import { html, raw, esc, mount } from '../../../core/dom.js';
import { STRINGS } from '../../../strings/en.js';
import { isLaptopHost } from '../../../shared/laptop-host.js';

const T = STRINGS.editor;

const MOVE_KIND_LABEL = { zoom: 'Zoom', pan: 'Pan', text: 'Text', graphic: 'Graphic', sticker: 'Sticker' };

function moveHtml(move, i) {
  const name = move.name ?? MOVE_KIND_LABEL[move.kind] ?? move.kind ?? `Move ${i + 1}`;
  const startLabel = move.startS != null ? `${move.startS.toFixed(1)} s` : '';
  return `<li class="moves-item" data-id="${esc(move.id ?? '')}">
    <span class="moves-item__num">${i + 1}</span>
    <span class="moves-item__name">${esc(name)}</span>
    <span class="moves-item__time">${esc(startLabel)}</span>
  </li>`;
}

function movesFromProject(project) {
  return project?.package?.moves ?? [];
}

/**
 * createMovesPanel(el, { project, onSaveMoves, isLaptop })
 * → { update({ project, pendingCount }), destroy() }
 *
 * pendingCount: number of moves that have unsaved local edits (tracked externally).
 */
export function createMovesPanel(el, { project, onSaveMoves, isLaptop = isLaptopHost() }) {
  let _moves = movesFromProject(project);
  let _pendingCount = 0;

  function render() {
    const saveLabel = _pendingCount > 0 ? `Save moves (${_pendingCount})` : 'No unsaved moves';
    const saveDisabled = _pendingCount === 0 || !isLaptop;
    const saveReason = !isLaptop ? T.inspector.onlyLaptop : null;

    const list = _moves.length
      ? html`<ul class="moves-list">${raw(_moves.map(moveHtml).join(''))}</ul>`
      : html`<p class="panel-empty">No moves yet.</p>`;

    mount(el, html`<div class="panel-moves">
      <div class="panel-moves__header">
        <h2 class="panel-title">${T.panels.moves}</h2>
        <button class="btn btn--secondary btn--sm"
          ${saveDisabled ? raw(`disabled aria-disabled="true"`) : ''}
          ${saveReason ? raw(`title="${esc(saveReason)}"`) : ''}
          data-action="save-moves">
          ${esc(saveLabel)}
        </button>
      </div>
      ${list}
      ${!isLaptop ? html`<p class="panel-phone-notice">${T.inspector.onlyLaptop}</p>` : raw('')}
    </div>`);
    bindEvents();
  }

  function bindEvents() {
    const saveBtn = el.querySelector('[data-action="save-moves"]');
    if (saveBtn && !saveBtn.disabled) {
      saveBtn.addEventListener('click', () => onSaveMoves?.(_moves));
    }
  }

  render();

  return {
    update({ project: p, pendingCount = 0 }) {
      _moves = movesFromProject(p);
      _pendingCount = pendingCount;
      render();
    },
    destroy() { el.innerHTML = ''; },
  };
}
