// E1-C: tool-row.js — phone-only bottom tool row for the editor.
// Shows icons for Story / Media / Cards / Moves / Inspector tabs on small screens.
// Hidden via CSS at ≥ 480 px (the laptop breakpoint). No inline style. R4-V2 E1.
import { html, raw, esc, mount } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.editor;

const TOOLS = [
  { key: 'story',    label: 'Story',    icon: '#i-list'      },
  { key: 'media',    label: 'Media',    icon: '#i-film'      },
  { key: 'cards',    label: 'Cards',    icon: '#i-caption'   },
  { key: 'moves',    label: 'Moves',    icon: '#i-sparkles'  },
  { key: 'insp',     label: 'Inspect',  icon: '#i-sliders'   },
];

function toolRowHtml(activeKey) {
  return html`<nav class="ed-tool-row" aria-label="Editor panels">
    ${raw(TOOLS.map((t) => {
      const active = t.key === activeKey;
      return `<button class="ed-tool-btn${active ? ' ed-tool-btn--active' : ''}"
        data-panel="${esc(t.key)}"
        aria-pressed="${active}"
        aria-label="${esc(t.label)}">
        <svg class="i" aria-hidden="true" focusable="false"><use href="${esc(t.icon)}"/></svg>
        <span class="ed-tool-btn__label">${esc(t.label)}</span>
      </button>`;
    }).join(''))}
  </nav>`;
}

/**
 * createToolRow(el, { activeKey, onSwitch })
 * → { update({ activeKey }), destroy() }
 *
 * Dispatches the tool name via onSwitch(key) when tapped.
 */
export function createToolRow(el, { activeKey = 'story', onSwitch }) {
  let _active = activeKey;

  function render() {
    mount(el, toolRowHtml(_active));
    el.querySelectorAll('[data-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.panel;
        if (key) onSwitch?.(key);
      });
    });
  }

  render();

  return {
    update({ activeKey: k }) {
      _active = k;
      render();
    },
    destroy() { el.innerHTML = ''; },
  };
}
