// Studio → "Poori AI video": voice engine picker, AI clips option, status steps.
// Mounted as a tab panel in Studio for scripted items alongside AI Edit.
// CSP: no inline styles, no inline handlers. html`` escapes all data; raw() never wraps data.
import { api, act, html, remount, mount, toast } from '../lib.js';
// Phase 5 (31 Oct 2026): user-friendly voice run error messages.
import { friendlyRunError } from '../voice-strings.js';
import { canElevenLabs } from '../can-do.js';
import { mountReelEngine } from './studio-reelengine.js'; // R3-PORT-4

const POLL_MS = 15000;

const STATUS_BADGE = {
  done: 'good',
  running: 'busy',
  failed: 'danger',
  pending: '',
  queued: '',
  'needs-review': 'warn',
  skipped: '',
  cancelled: 'warn',
};

function stepBadge(status) {
  return html`<span class="badge ${STATUS_BADGE[status] ?? ''}">${status}</span>`;
}

function engineCard(e, chosen, onChoose) {
  const checked = chosen === e.id;
  const id = `fullai-engine-${e.id}`;
  const ownBadge = e.ownVoice ? html`<span class="badge good">your voice</span> ` : '';
  const costText = e.estimate.credits != null
    ? `~${e.estimate.credits} credits`
    : 'free';
  const timeText = e.estimate.minutes > 0 ? `~${e.estimate.minutes} min` : 'instant';
  const missingHtml = e.missing.length
    ? html`<ul class="fullai-missing">${e.missing.map((m) => html`<li>${m}</li>`)}</ul>`
    : '';
  return html`
    <label class="fullai-engine-card ${checked ? 'selected' : ''} ${e.ready ? '' : 'not-ready'}">
      <input type="radio" name="fullai-voice" value="${e.id}" ${checked ? 'checked' : ''} ${e.ready ? '' : 'disabled'}>
      <span class="fullai-engine-name">${e.label}</span>
      ${ownBadge}<span class="fullai-engine-meta">${costText} · ${timeText}</span>
      ${missingHtml}
    </label>`;
}

function stepsHtml(steps) {
  return html`
    <ol class="fullai-steps">
      ${steps.map((s) => html`
        <li class="fullai-step fullai-step--${s.status}">
          ${stepBadge(s.status)} <span>${s.label}</span>
          ${s.error ? html`<span class="fullai-step-error small">${s.error}</span>` : ''}
          ${s.detail ? html`<span class="small muted">${s.detail}</span>` : ''}
        </li>`)}
    </ol>`;
}

export function mountFullAi(body, item, refresh, stillShown = () => true) {
  const id = item.id;
  let pollTimer = null;

  function stopPolling() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  }

  function scheduleNextPoll(render) {
    stopPolling();
    pollTimer = setTimeout(() => {
      if (!stillShown()) { stopPolling(); return; }
      render();
    }, POLL_MS);
  }

  async function render() {
    let data;
    try {
      data = await api('GET', `/api/content/${id}/full-ai`);
    } catch (err) {
      if (stillShown()) mount(body, html`<div class="alert danger"><span>AI voice video data could not be loaded: ${err.message}</span></div>`);
      return;
    }
    if (!stillShown()) return;

    const { engines, aiClipEngines, elevenlabsCredits, kaggleMeter, humanOnly, status, voiceRun = null } = data;
    const running = status.steps.some((s) => ['running','queued'].includes(s.status));
    const anyFailed = status.steps.some((s) => s.status === 'failed');
    const started = Boolean(status.started);

    // Default to kokoro — it needs nothing extra. The user must actively choose another engine.
    const defaultEngine = 'kokoro';
    const formId = `fullai-form-${id}`;

    remount(body, html`
      <div class="fullai-panel">
        <p class="fullai-lead">AI voice video: script to video end-to-end — choose a voice, AI clips are optional, everything else is automatic.</p>

        ${humanOnly ? html`<div class="alert warn fullai-humanonly-warn" role="alert"><strong>Human-only mode is on:</strong> QC will block an AI voice video until you turn off Human-only in Setup → Publishing.</div>` : ''}

        <section class="fullai-section" aria-labelledby="fullai-voice-heading">
          <h3 id="fullai-voice-heading">Choose voice</h3>
          <div class="fullai-engines" id="${formId}-engines" role="radiogroup" aria-label="Voice engine">
            ${engines.filter((e) => e.id !== 'elevenlabs' || canElevenLabs(engines).ok).map((e) => engineCard(e, defaultEngine))}
          </div>
          ${voiceRun ? html`
            <div class="fullai-voice-run">
              <span>Voice run: <strong>${voiceRun.status}</strong></span>
              ${voiceRun.cancellable ? html`
                <button class="btn sm danger" type="button" data-cancel-run="${voiceRun.id}">Stop</button>
              ` : ''}
              ${voiceRun.cleanupPending?.length ? html`<span class="small muted"> · cleanup running</span>` : ''}
              ${voiceRun.error ? html`<span class="small danger fullai-run-error">${friendlyRunError(voiceRun.error)}</span>` : ''}
            </div>` : ''}
          ${elevenlabsCredits ? html`<p class="small fullai-credits-row">ElevenLabs credits left: <strong>${elevenlabsCredits.left}</strong> / ${elevenlabsCredits.limit}${elevenlabsCredits.resetsAt ? ` · reset: ${new Date(elevenlabsCredits.resetsAt).toLocaleDateString('en-IN')}` : ''}</p>` : ''}
        </section>

        <section class="fullai-section" aria-labelledby="fullai-clips-heading">
          <h3 id="fullai-clips-heading">AI clips (optional)</h3>
          <div class="fullai-clips-row" role="radiogroup" aria-label="AI clips engine">
            <label class="fullai-clips-option">
              <input type="radio" name="fullai-clips" value="none" checked> No AI clips
            </label>
            ${aiClipEngines.map((e) => html`
              <label class="fullai-clips-option">
                <input type="radio" name="fullai-clips" value="${e.id}"> ${e.label}
                ${e.note ? html`<span class="fullai-clips-note small">${e.note}</span>` : ''}
              </label>`)}
          </div>
          <p class="small muted">Kaggle GPU meter: <strong>${kaggleMeter.minutesUsed ?? 0}</strong> / ${kaggleMeter.budgetMinutes ?? 30} min this week${kaggleMeter.owner ? ` (${kaggleMeter.owner})` : ''}.</p>
        </section>

        ${started ? html`
          <section class="fullai-section fullai-status-section" aria-labelledby="fullai-status-heading">
            <h3 id="fullai-status-heading">Steps</h3>
            ${stepsHtml(status.steps)}
          </section>` : ''}

        <div class="fullai-actions">
          <button class="btn primary fullai-start-btn" type="button" data-start
            ${running ? 'disabled' : ''}>
            ${running
              ? html`<span class="spin" aria-hidden="true"></span> Working…`
              : started ? 'Restart' : 'Start'}
          </button>
          ${running ? html`<span class="small muted">Automatically updates every 15 s.</span>` : ''}
          ${anyFailed ? html`<span class="badge danger small">A step failed — check the steps above</span>` : ''}
        </div>
      </div>`);

    // Wire the start button.
    body.querySelector('[data-start]')?.addEventListener('click', (ev) => {
      const btn = ev.currentTarget;
      act(btn, async () => {
        const checkedEngine = body.querySelector('input[name="fullai-voice"]:checked');
        if (!checkedEngine) {
          toast('Choose a voice first', 'bad');
          return;
        }
        const voiceEngine = checkedEngine.value;
        const clipsRaw = body.querySelector('input[name="fullai-clips"]:checked')?.value ?? 'none';
        const aiClipsEngine = clipsRaw === 'none' ? null : clipsRaw;
        await api('POST', `/api/content/${id}/full-ai`, {
          voice: { engine: voiceEngine },
          aiClips: { engine: aiClipsEngine },
        });
        toast('AI voice video started!');
        render();
      });
    });

    // Cancel voice run button.
    body.querySelector('[data-cancel-run]')?.addEventListener('click', (ev) => {
      const btn = ev.currentTarget;
      const runId = btn.dataset.cancelRun;
      act(btn, async () => {
        await api('POST', `/api/voice-runs/${runId}/cancel`);
        render();
      });
    });

    // Poll while running.
    if (running) {
      scheduleNextPoll(render);
    } else {
      stopPolling();
    }
  }

  render().catch((err) => {
    if (stillShown()) mount(body, html`<div class="alert danger"><span>Panel could not load: ${err.message}</span></div>`);
  });

  // Cleanup: stop polling when the panel is replaced.
  return stopPolling;
}

// R3-PORT-4: the tab = the voice panel above and the 3D reel engine card below, each in its own box, so the voice panel's
// 15-second redraw never touches the card. Returns one clean-up.
export function mountFullAiTab(body, item, refresh, stillShown = () => true) {
  const main = document.createElement('div');
  const engine = document.createElement('div');
  body.replaceChildren(main, engine);
  const stopVoice = mountFullAi(main, item, refresh, stillShown);
  const stopEngine = mountReelEngine(engine, item, stillShown);
  return () => {
    stopVoice?.();
    stopEngine?.();
  };
}
