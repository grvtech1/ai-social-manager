// E1-C: panels/story.js — the Story panel (left-hand scene list).
// Renders the ordered list of story points; clicking selects that scene on the timeline.
// No inline style; no unescaped data via innerHTML. R4-V2 E1.
import { html, raw, esc, mount } from '../../../core/dom.js';
import { STRINGS } from '../../../strings/en.js';

const T = STRINGS.editor;

/** Role badge label. Falls back to the raw role key. */
function roleBadge(role) {
  const map = { hook: 'Hook', context: 'Main', cta: 'CTA' };
  return map[role] ?? role;
}

/** Abbreviated layout label shown as a small chip. */
function layoutChip(layout) {
  const map = { face: 'F', split: 'S', cutaway: 'B' };
  return map[layout ?? 'face'] ?? '?';
}

function storyListHtml(points, selectedId) {
  if (!points?.length) {
    return html`<p class="panel-empty">${T.inspector.noSelection}</p>`;
  }

  return html`<ol class="story-list" role="listbox" aria-label="${T.panels.story}">
    ${raw(points.map((p, i) => {
      const sel = p.id === selectedId;
      const badge = roleBadge(p.role);
      const chip = layoutChip(p.layout);
      const excerpt = (p.line ?? '').slice(0, 60) || `Scene ${i + 1}`;
      return `<li class="story-item${sel ? ' story-item--selected' : ''}"
          role="option" aria-selected="${sel}"
          data-id="${esc(p.id)}" tabindex="${sel ? '0' : '-1'}">
        <span class="story-item__num">${i + 1}</span>
        <span class="story-item__badge" data-role="${esc(p.role ?? '')}">${esc(badge)}</span>
        <span class="story-item__chip">${esc(chip)}</span>
        <span class="story-item__line">${esc(excerpt)}</span>
      </li>`;
    }).join(''))}
  </ol>`;
}

/**
 * createStoryPanel(el, { project, selectedId, onSelect })
 * → { update({ project, selectedId }), destroy() }
 */
export function createStoryPanel(el, { project, selectedId, onSelect }) {
  let _points = project?.package?.story?.points ?? [];
  let _selected = selectedId ?? null;

  function render() {
    mount(el, html`<div class="panel-story">
      <h2 class="panel-title">${T.panels.story}</h2>
      ${storyListHtml(_points, _selected)}
    </div>`);
    bindEvents();
  }

  function bindEvents() {
    el.querySelectorAll('.story-item').forEach((item) => {
      item.addEventListener('click', () => {
        const id = item.dataset.id;
        if (id) onSelect?.(id);
      });
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const id = item.dataset.id;
          if (id) onSelect?.(id);
        }
      });
    });
  }

  render();

  return {
    update({ project: p, selectedId: s }) {
      _points = p?.package?.story?.points ?? [];
      _selected = s ?? null;
      render();
    },
    destroy() { el.innerHTML = ''; },
  };
}
