// E1-C: panels/cards.js — the Cards panel (caption overlays on the timeline).
// Lists caption cards; clicking a card focuses the inspector's Caption group.
// No inline style; no unescaped data via innerHTML. R4-V2 E1.
import { html, raw, esc, mount } from '../../../core/dom.js';
import { STRINGS } from '../../../strings/en.js';

const T = STRINGS.editor;

function cardHtml(card, i) {
  const text = card.text ?? '';
  const excerpt = text.slice(0, 60) || `Card ${i + 1}`;
  const startLabel = card.startS != null ? `${card.startS.toFixed(1)} s` : '';
  return `<li class="cards-item" data-id="${esc(card.id ?? '')}">
    <span class="cards-item__time">${esc(startLabel)}</span>
    <span class="cards-item__text">${esc(excerpt)}</span>
  </li>`;
}

function cardsFromProject(project) {
  return project?.package?.captions?.cards ?? [];
}

/**
 * createCardsPanel(el, { project, onSelectCard })
 * → { update({ project }), destroy() }
 */
export function createCardsPanel(el, { project, onSelectCard }) {
  let _cards = cardsFromProject(project);

  function render() {
    const content = _cards.length
      ? html`<ul class="cards-list">${raw(_cards.map(cardHtml).join(''))}</ul>`
      : html`<p class="panel-empty">No caption cards. Apply changes to generate captions.</p>`;
    mount(el, html`<div class="panel-cards">
      <h2 class="panel-title">${T.panels.cards}</h2>
      ${content}
    </div>`);
    bindEvents();
  }

  function bindEvents() {
    el.querySelectorAll('.cards-item').forEach((item) => {
      item.addEventListener('click', () => {
        const id = item.dataset.id;
        if (id) onSelectCard?.(id);
      });
    });
  }

  render();

  return {
    update({ project: p }) {
      _cards = cardsFromProject(p);
      render();
    },
    destroy() { el.innerHTML = ''; },
  };
}
