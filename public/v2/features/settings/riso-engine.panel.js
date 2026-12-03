// Settings > System > Research tab: Riso engine card.
// Reads GET /api/riso/engine (active pack sha12 + createdAt, file count).
// Buttons: "Update engine" (import HEAD _riso files into a new pack) and
//          "Activate" (activate a pack by sha12 from a text input).
// All writes are laptop-only; a phone gets a "laptop only" note instead.
// Simple English labels (no Hinglish in app UI).
// Wired into system.panels.js by calling risoEngineActions(ctx) for the click handler.
import { html } from '../../core/dom.js';
import { fold } from './settings-a.parts.js';

const ENGINE_URL = '/api/riso/engine';
const UPDATE_URL = '/api/riso/engine/update';
const ACTIVATE_URL = '/api/riso/engine/activate';

/** Format a createdAt ISO string as a human-readable "3 Dec 2026, 14:30" */
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return iso;
  }
}

/** The inner body of the Riso engine card. */
function engineBody({ activeSha, createdAt, fileCount, scratchConfigured, readOnly }) {
  const noConfig = !scratchConfigured;
  const noSha = !activeSha;
  const statusText = noConfig
    ? 'Riso scratch folder is not set up yet.'
    : noSha
      ? 'No engine pack is active.'
      : `Active pack: ${activeSha} · imported ${fmtDate(createdAt)}${fileCount != null ? ` · ${fileCount} files` : ''}`;

  return html`
<p class="pp-set-meta" id="riso-engine-status">${statusText}</p>
${readOnly
  ? html`<p class="hint">These actions are only available on the laptop.</p>`
  : html`
<div class="pp-set-actions" style="flex-wrap:wrap;gap:8px;">
  <button class="pp-btn pp-btn--secondary" data-action="riso-engine-update" type="button"${noConfig ? ` aria-disabled="true" title="Set up the Riso scratch folder in local-tools first"` : ''}>
    Update engine
  </button>
</div>
<div class="pp-set-inlineform" style="display:flex;gap:8px;margin-top:8px;" data-problem-host>
  <label class="sr-only" for="riso-activate-sha">Pack SHA to activate</label>
  <input
    class="input"
    id="riso-activate-sha"
    type="text"
    maxlength="12"
    placeholder="sha12 (e.g. a1b2c3d4e5f6)"
    autocomplete="off"
    spellcheck="false"
    style="font-family:monospace;width:14ch;"
    ${noConfig ? `aria-disabled="true"` : ''}
  />
  <button class="pp-btn pp-btn--ghost" data-action="riso-engine-activate" type="button"${noConfig ? ` aria-disabled="true"` : ''}>
    Activate
  </button>
</div>
`}`;
}

/** The Riso engine fold card HTML (static; pass engine data from GET /api/riso/engine). */
export function risoEngineHtml(engineData, { readOnly = false, open = true } = {}) {
  return fold({
    open,
    id: 'sys-riso-engine',
    title: 'Riso engine',
    state: engineData?.activeSha ? engineData.activeSha.slice(0, 7) : 'No active pack',
    sub: 'The engine pack that runs when you start a riso render. Update pulls the latest _riso files from the laptop.',
    body: engineBody({ ...engineData, readOnly }),
  });
}

/** Returns click actions for data-action="riso-engine-update" and "riso-engine-activate". */
export function risoEngineActions({ api, reload, root, done, problem }) {
  return {
    'riso-engine-update': async (el) => {
      el.disabled = true;
      try {
        const res = await api('POST', UPDATE_URL);
        done(`Engine updated — new pack: ${res.sha12}`);
        reload();
      } finally {
        el.disabled = false;
      }
    },
    'riso-engine-activate': async (el) => {
      const input = root?.querySelector('#riso-activate-sha');
      const sha = input?.value?.trim() ?? '';
      if (!sha || sha.length !== 12) {
        problem('Enter the 12-character sha12', input ?? el);
        return;
      }
      el.disabled = true;
      try {
        await api('POST', ACTIVATE_URL, { sha });
        if (input) input.value = '';
        done(`Pack ${sha} is now active.`);
        reload();
      } finally {
        el.disabled = false;
      }
    },
  };
}

/** Load the engine data for the card. Returns the GET /api/riso/engine response or null on error. */
export async function loadRisoEngine(deps) {
  try {
    return await (deps.api ?? (async (m, u) => { const r = await fetch(u, { method: m }); return r.json(); }))('GET', ENGINE_URL);
  } catch {
    return null;
  }
}
