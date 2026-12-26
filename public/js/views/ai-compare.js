// "AI muqabla": the same task to both free AIs (Gemini, OpenRouter), the results side by side with the AI's name hidden
// (A / B) until he clicks the best one or "Koi achha nahi". Opened from Studio → Aur options (a video's script), Ideas →
// Idea inbox (one idea draft), Studio → Script tab beside a scene's "Rewrite with AI…" (that scene, with his rewrite
// instruction: the same box as the rewrite) and Community beside "Draft reply" (that comment's reply draft); the
// scoreboard sits in Setup → AI. His pick is a click only: nothing typed is sent with it.
// Server: src/web/api-ai-compare.js. The *Html functions are pure (tests render them without a browser).
import { api, act, field, html, mount, modal, showError } from '../lib.js';

const POLL_MS = 3000;
const TASK_TEXT = Object.freeze({
  script: 'this video\'s script (hooks, title too)', ideas: 'a new idea draft',
  scene: 'new lines for this scene (based on your instruction, like "Rewrite with AI")', comments: 'a reply draft for this comment',
});
// Where his pick goes, in one line, when the usual path is not obvious.
const TASK_NOTE = Object.freeze({
  scene: 'The chosen version replaces the scene and triggers a render (like Rewrite with AI).',
  comments: 'The chosen reply goes to this comment\'s draft only — you approve and send it; nothing is sent automatically.',
});
const JSON_TEXT = Object.freeze({ clean: 'JSON: first parse OK', repaired: 'JSON: repaired OK', failed: 'JSON: parse failed' });

const secs = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : '—');

/** The scene-rewrite instruction box: the same one in "Rewrite with AI…" and in its AI muqabla (Studio). */
export function sceneAskField(value = '') {
  return field({ label: 'What should change?', name: 'instructions', type: 'textarea', value, help: 'e.g. "Use an example from a college assignment" or "Make the bullets shorter".' });
}

/** Before it runs: who takes part (and why not), the calls, $0, and the third-party line for private work. */
export function planHtml(plan) {
  return html`<ul class="compare-providers">${plan.providers.map((p) => html`<li>${p.eligible ? html`<span class="badge good">included</span>` : html`<span class="badge">not included</span>`}
    <strong>${p.name}</strong> <code>${p.model}</code>${p.eligible ? '' : html` <span class="muted small">— ${p.why}</span>`}</li>`)}</ul>
    <p class="small">${plan.summary}</p>
    ${plan.notice ? html`<p class="help">${plan.notice}</p>` : ''}
    ${plan.canRun ? '' : html`<div class="alert warn small"><span>${plan.why}</span></div>`}`;
}

/** What the run is about, above the results: the scene (its old line and his instruction) or the comment. */
function subjectHtml(subject) {
  if (subject?.kind === 'scene') {
    return html`<p class=”small”><strong>Scene ${subject.sceneNo}</strong>, before: “${subject.before}”</p><p class=”small muted”>Your instruction: “${subject.ask}”</p>`;
  }
  if (subject?.kind === 'comment') return html`<p class="small"><strong>Comment</strong>${subject.author ? ` (${subject.author})` : ''}: “${subject.text}”</p>`;
  return '';
}

/** The facts next to one result: JSON, time, the app's own checks (for a news script what is outside its fact pack; for one line the figures, names and "not" it changed, in words). */
function factsHtml(e, task) {
  if (e.outcome === 'busy') return html`<li>busy / unavailable (not counted)</li>`;
  if (e.outcome !== 'ok') return html`<li>Fail: ${e.error ?? 'nothing produced'}</li><li>Time: ${secs(e.ms)}</li>`;
  return html`<li>${JSON_TEXT[e.jsonStatus] ?? 'JSON: —'}</li><li>Time: ${secs(e.ms)}</li>
    <li>Checks: ${e.findings ?? 0} finding${e.findings === 1 ? '' : 's'}${Number.isFinite(e.factProblems) && task !== 'scene' ? html` · outside fact pack: ${e.factProblems}` : ''}</li>
    ${task === 'scene' ? (e.checks ?? []).slice(0, e.factProblems ?? 0).map((c) => html`<li><strong>${c}</strong></li>`) : ''}`;
}

/** A result's own content: a script / idea (title, hooks, lines), a scene (its new line, what is on screen) or a reply. */
function previewHtml(task, p) {
  if (task === 'scene') {
    return html`<p>${p.narration}</p>
      <p class="small">On-screen: <span class="badge">${p.visualType}</span> ${p.visualText}</p>
      ${p.bullets?.length ? html`<ul class="small">${p.bullets.map((b) => html`<li>${b}</li>`)}</ul>` : ''}`;
  }
  if (task === 'comments') return html`<p class="compare-line">${p.reply}</p>`;
  return html`<p><strong>${p.title}</strong></p>
    <p class="small">Hook: “${p.hook}”</p>
    ${p.question ? html`<p class="small">${p.question} → <em>${p.takeaway ?? ''}</em></p>` : ''}
    <details><summary class="small">All three hooks and all lines</summary>
      <ol class="small">${(p.hooks ?? []).map((h) => html`<li>${h}</li>`)}</ol>
      ${(p.lines ?? []).map((l) => html`<p class="small compare-line">${l}</p>`)}
      ${p.cover ? html`<p class="help">Cover: ${p.cover}</p>` : ''}</details>`;
}

/** One result card: blind (just its letter) until the verdict; then its AI and model. */
export function resultCardHtml(e, { decided = false, picked = false, task = 'script' } = {}) {
  const p = e.outcome === 'ok' ? e.preview : null;
  return html`<div class="card compare-card${picked ? ' picked' : ''}">
    <div class="spread"><h3>${e.label}${decided && e.providerLabel ? html` <span class="compare-who">= ${e.providerLabel} · <code>${e.model ?? ''}</code></span>` : ''}</h3>${picked ? html`<span class="badge good">your pick</span>` : ''}</div>
    <ul class="compare-facts small">${factsHtml(e, task)}</ul>
    ${p ? html`${previewHtml(task, p)}
      ${e.checks?.length ? html`<details><summary class="small">Check details (${e.checks.length})</summary><ul class="small">${e.checks.map((c) => html`<li>${c}</li>`)}</ul></details>` : ''}
      ${decided ? '' : html`<button class="btn primary" type="button" data-pick="${e.label}">${e.label} is best</button>`}` : ''}
  </div>`;
}

/** A run: still writing, failed, his choice to make (blind), or decided (names shown). */
export function runHtml(view) {
  if (view.status === 'queued' || view.status === 'running') {
    return html`<div class="alert info"><span class="row"><span class="spin" aria-hidden="true"></span><span>Comparison running: both AIs are writing (1–3 min). Closing this window will not stop it.</span></span></div>`;
  }
  if (view.status === 'failed') return html`<div class="alert danger"><span>Comparison failed: ${view.error ?? ''}</span></div><div class="row"><button class="btn" type="button" data-again>New comparison</button></div>`;
  const decided = view.status === 'decided';
  const anyOk = view.entries.some((e) => e.outcome === 'ok');
  return html`${subjectHtml(view.subject)}<p class="small">${decided
    ? (view.verdict === 'none' ? 'Result: none chosen (nothing changed). Names are now visible.' : `Result: ${view.pickedLabel} chosen. Names are now visible.`)
    : 'Names are hidden (A / B): look at the result, not the brand. Names appear once you choose.'}</p>
    ${view.skipped?.length ? html`<p class="help">Skipped this time: ${view.skipped.map((s) => `${s.name} (${s.why})`).join(', ')}</p>` : ''}
    <div class="grid g2 compare-grid">${view.entries.map((e) => resultCardHtml(e, { decided, picked: decided && view.pickedLabel === e.label, task: view.task }))}</div>
    ${decided ? html`<div class="row"><button class="btn" type="button" data-again>New comparison</button></div>`
    : html`<div class="row"><button class="btn" type="button" data-pick="none">None of these</button>${anyOk ? '' : html`<span class="muted small">Both failed. Click "None of these", then try a new comparison later.</span>`}</div>`}`;
}

const pickedToast = (task, out) => {
  if (out.view.verdict === 'none') return 'Noted: nothing changed. Counted in the scoreboard.';
  if (task === 'ideas') return 'Draft added to the Idea inbox — approve it there.';
  if (task === 'comments') return 'Reply added to the draft — review it, then approve. Nothing was sent.';
  if (task === 'scene') return `Scene updated: new version v${out.versionNo} created, render started.`;
  return `New version v${out.versionNo} created${out.waitingFor ? ` (render: after ${out.waitingFor})` : ', render started'}.`;
};

/**
 * The compare window for `task`: 'script' (contentId), 'ideas', 'scene' (contentId + target: the scene id; his
 * instruction is typed in the window, in the rewrite's own box) or 'comments' (target: the comment id). onPicked runs
 * after his pick.
 */
export async function openAiCompare({ task, contentId = null, target = null, onPicked = null }) {
  const q = new URLSearchParams({ task, ...(contentId ? { contentId } : {}), ...(target ? { target } : {}) });
  const [plan, runs] = await Promise.all([api('GET', `/api/ai/compare/plan?${q}`), api('GET', `/api/ai/compare/runs?${q}`)]);
  const open = runs.find((r) => ['queued', 'running', 'ready'].includes(r.status));
  let timer = null;
  modal('AI compare: which AI writes better?', html`<p class="small">One prompt sent to both free AIs for ${TASK_TEXT[task] ?? task}. Pick the best result; JSON, time, and app checks are shown with each. Your pick follows its normal path; the other is kept for reference.</p>${TASK_NOTE[task] ? html`<p class="help">${TASK_NOTE[task]}</p>` : ''}<div data-slot></div>`.toString(), {
    wide: true,
    onClose: () => clearTimeout(timer),
    onMount: (body) => {
      const slot = body.querySelector('[data-slot]');
      const showPlan = async (fresh = plan, ask = '') => {
        mount(slot, html`${task === 'scene' ? sceneAskField(ask) : ''}${planHtml(fresh)}<div class="row"><button class="btn primary" type="button" data-start ${fresh.canRun ? '' : 'disabled'}>Start comparison (${fresh.calls} calls, $0)</button></div>`);
        slot.querySelector('[data-start]').onclick = (e) => act(e.target, async () => {
          // A scene compare carries his rewrite instruction (the rewrite's own input); no other compare sends text.
          const instructions = task === 'scene' ? slot.querySelector('[name=instructions]').value : undefined;
          const r = await api('POST', '/api/ai/compare', { task, contentId, target, ...(task === 'scene' ? { instructions } : {}) });
          await showRun(r.runId);
        });
      };
      const paint = (view) => {
        mount(slot, runHtml(view));
        slot.querySelector('[data-again]')?.addEventListener('click', (e) => act(e.target, async () => showPlan(await api('GET', `/api/ai/compare/plan?${q}`), view.subject?.ask ?? '')));
        slot.querySelectorAll('[data-pick]').forEach((b) => {
          b.onclick = () => act(b, async () => {
            // A click only: the label is the whole request.
            const out = await api('POST', `/api/ai/compare/${encodeURIComponent(view.id)}/pick`, { label: b.dataset.pick });
            paint(out.view);
            onPicked?.(out);
            return out;
          }, (out) => pickedToast(task, out));
        });
      };
      const showRun = async (runId) => {
        if (!slot.isConnected) return;
        const view = await api('GET', `/api/ai/compare/${encodeURIComponent(runId)}`);
        clearTimeout(timer);
        paint(view);
        if (view.status === 'queued' || view.status === 'running') timer = setTimeout(() => showRun(runId).catch(showError), POLL_MS);
      };
      (open ? showRun(open.id) : showPlan()).catch(showError);
    },
  });
}

const failText = (p) => {
  const tries = p.compares + p.dailyCalls;
  if (!tries) return '—';
  return `${Math.round((p.failRate ?? 0) * 100)}% (${p.failures}/${tries})${p.busy ? ` · busy ${p.busy}` : ''}`;
};

/** Setup → AI: per task and AI, from his picks and from daily use (a busy pick that fell back counts as its fail). */
export function scoreboardHtml(board) {
  return html`<div class="card compare-board"><h3>AI compare: scoreboard</h3>
    <p class="small">Studio → More options → <strong>AI compare</strong> (script, hooks, title), Ideas → Idea inbox → <strong>AI compare: 1 idea</strong>, Studio → Script tab scene <strong>AI compare…</strong> and Community comment <strong>AI compare…</strong>. Same task sent to both free AIs with names hidden; your pick is counted here. Advice after ${board.minForAdvice} comparisons.</p>
    ${board.tasks.map((t) => html`<h4>${t.label}</h4><p class="small"><strong>${t.recommendation}</strong></p>
      ${t.providers.length ? html`<div class="table-wrap"><table><thead><tr><th>AI</th><th>Won</th><th>Lost</th><th>None of these</th><th>Avg time</th><th>Failed (comparison + daily)</th><th>Avg findings</th></tr></thead><tbody>
        ${t.providers.map((p) => html`<tr><td>${p.label}</td><td>${p.wins}</td><td>${p.losses}</td><td>${p.none}</td><td>${secs(p.avgMs)}</td><td>${failText(p)}</td><td>${p.avgFindings ?? '—'}</td></tr>`)}
      </tbody></table></div>` : ''}`)}
  </div>`;
}

export async function scoreboardCard() {
  try {
    return scoreboardHtml(await api('GET', '/api/ai/compare/scoreboard'));
  } catch (err) {
    return html`<div class="card"><p class="small muted">AI compare scoreboard could not load: ${err.message}</p></div>`;
  }
}
