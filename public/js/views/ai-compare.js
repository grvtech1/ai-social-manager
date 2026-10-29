// "AI muqabla": the same task to both free AIs (Gemini, OpenRouter), the results side by side with the AI's name hidden
// (A / B) until he clicks the best one or "Koi achha nahi". Opened from Studio → Aur options (a video's script), Ideas →
// Idea inbox (one idea draft), Studio → Script tab beside a scene's "Rewrite with AI…" (that scene, with his rewrite
// instruction: the same box as the rewrite) and Community beside "Draft reply" (that comment's reply draft); the
// scoreboard sits in Setup → AI. His pick is a click only: nothing typed is sent with it.
// Server: src/web/api-ai-compare.js. The *Html functions are pure (tests render them without a browser).
import { api, act, field, html, mount, modal, showError } from '../lib.js';

const POLL_MS = 3000;
const TASK_TEXT = Object.freeze({
  script: 'is video ka script (hooks, title bhi)', ideas: 'ek naya idea draft',
  scene: 'is scene ki nayi lines (aapki baat ke hisaab se, jaise "Rewrite with AI")', comments: 'is comment ka reply draft',
});
// Where his pick goes, in one line, when the usual path is not obvious.
const TASK_NOTE = Object.freeze({
  scene: 'Chuna hua scene naya version banta hai, phir render (jaise Rewrite with AI).',
  comments: 'Chuna hua reply sirf is comment ke draft mein aata hai: Approve aur Send aap khud karte ho, apne aap kuch nahi jaata.',
});
const JSON_TEXT = Object.freeze({ clean: 'JSON: pehli baar sahi', repaired: 'JSON: repair ke baad sahi', failed: 'JSON: nahi bana' });

const secs = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : '—');

/** The scene-rewrite instruction box: the same one in "Rewrite with AI…" and in its AI muqabla (Studio). */
export function sceneAskField(value = '') {
  return field({ label: 'What should change?', name: 'instructions', type: 'textarea', value, help: 'e.g. "Use an example from a college assignment" or "Make the bullets shorter".' });
}

/** Before it runs: who takes part (and why not), the calls, $0, and the third-party line for private work. */
export function planHtml(plan) {
  return html`<ul class="compare-providers">${plan.providers.map((p) => html`<li>${p.eligible ? html`<span class="badge good">shamil</span>` : html`<span class="badge">nahi</span>`}
    <strong>${p.name}</strong> <code>${p.model}</code>${p.eligible ? '' : html` <span class="muted small">— ${p.why}</span>`}</li>`)}</ul>
    <p class="small">${plan.summary}</p>
    ${plan.notice ? html`<p class="help">${plan.notice}</p>` : ''}
    ${plan.canRun ? '' : html`<div class="alert warn small"><span>${plan.why}</span></div>`}`;
}

/** What the run is about, above the results: the scene (its old line and his instruction) or the comment. */
function subjectHtml(subject) {
  if (subject?.kind === 'scene') {
    return html`<p class="small"><strong>Scene ${subject.sceneNo}</strong>, pehle: “${subject.before}”</p><p class="small muted">Aapne kaha: “${subject.ask}”</p>`;
  }
  if (subject?.kind === 'comment') return html`<p class="small"><strong>Comment</strong>${subject.author ? ` (${subject.author})` : ''}: “${subject.text}”</p>`;
  return '';
}

/** The facts next to one result: JSON, time, the app's own checks (and "fact pack se bahar" for a news script). */
function factsHtml(e) {
  if (e.outcome === 'busy') return html`<li>busy / abhi band (gina nahi jaata)</li>`;
  if (e.outcome !== 'ok') return html`<li>Fail: ${e.error ?? 'kuch nahi bana'}</li><li>Time: ${secs(e.ms)}</li>`;
  return html`<li>${JSON_TEXT[e.jsonStatus] ?? 'JSON: —'}</li><li>Time: ${secs(e.ms)}</li>
    <li>Checks: ${e.findings ?? 0} finding${e.findings === 1 ? '' : 's'}${Number.isFinite(e.factProblems) ? html` · fact pack se bahar: ${e.factProblems}` : ''}</li>`;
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
    <details><summary class="small">Teeno hooks aur saari lines</summary>
      <ol class="small">${(p.hooks ?? []).map((h) => html`<li>${h}</li>`)}</ol>
      ${(p.lines ?? []).map((l) => html`<p class="small compare-line">${l}</p>`)}
      ${p.cover ? html`<p class="help">Cover: ${p.cover}</p>` : ''}</details>`;
}

/** One result card: blind (just its letter) until the verdict; then its AI and model. */
export function resultCardHtml(e, { decided = false, picked = false, task = 'script' } = {}) {
  const p = e.outcome === 'ok' ? e.preview : null;
  return html`<div class="card compare-card${picked ? ' picked' : ''}">
    <div class="spread"><h3>${e.label}${decided && e.providerLabel ? html` <span class="compare-who">= ${e.providerLabel} · <code>${e.model ?? ''}</code></span>` : ''}</h3>${picked ? html`<span class="badge good">aapki pasand</span>` : ''}</div>
    <ul class="compare-facts small">${factsHtml(e)}</ul>
    ${p ? html`${previewHtml(task, p)}
      ${e.checks?.length ? html`<details><summary class="small">Checks ki list (${e.checks.length})</summary><ul class="small">${e.checks.map((c) => html`<li>${c}</li>`)}</ul></details>` : ''}
      ${decided ? '' : html`<button class="btn primary" type="button" data-pick="${e.label}">${e.label} sabse achha</button>`}` : ''}
  </div>`;
}

/** A run: still writing, failed, his choice to make (blind), or decided (names shown). */
export function runHtml(view) {
  if (view.status === 'queued' || view.status === 'running') {
    return html`<div class="alert info"><span class="row"><span class="spin" aria-hidden="true"></span><span>Muqabla chal raha hai: dono AI likh rahe hain (1–3 min). Yeh window band karoge to bhi chalta rahega.</span></span></div>`;
  }
  if (view.status === 'failed') return html`<div class="alert danger"><span>Muqabla fail hua: ${view.error ?? ''}</span></div><div class="row"><button class="btn" type="button" data-again>Naya muqabla</button></div>`;
  const decided = view.status === 'decided';
  const anyOk = view.entries.some((e) => e.outcome === 'ok');
  return html`${subjectHtml(view.subject)}<p class="small">${decided
    ? (view.verdict === 'none' ? 'Faisla: koi achha nahi (kuch nahi badla). Ab naam dikh rahe hain.' : `Faisla: ${view.pickedLabel} chuna. Ab naam dikh rahe hain.`)
    : 'Naam chhupe hain (A / B): result dekho, brand nahi. Chunte hi naam dikh jaayenge.'}</p>
    ${view.skipped?.length ? html`<p class="help">Is baar nahi: ${view.skipped.map((s) => `${s.name} (${s.why})`).join(', ')}</p>` : ''}
    <div class="grid g2 compare-grid">${view.entries.map((e) => resultCardHtml(e, { decided, picked: decided && view.pickedLabel === e.label, task: view.task }))}</div>
    ${decided ? html`<div class="row"><button class="btn" type="button" data-again>Naya muqabla</button></div>`
    : html`<div class="row"><button class="btn" type="button" data-pick="none">Koi achha nahi</button>${anyOk ? '' : html`<span class="muted small">Dono fail hue: "Koi achha nahi" dabao, phir baad mein naya muqabla.</span>`}</div>`}`;
}

const pickedToast = (task, out) => {
  if (out.view.verdict === 'none') return 'Theek hai: kuch nahi badla. Scoreboard mein gina gaya.';
  if (task === 'ideas') return 'Idea inbox mein draft aa gaya: wahan Approve karo.';
  if (task === 'comments') return 'Reply draft mein aa gaya: dekh lo, phir Approve. Bheja kuch nahi gaya.';
  if (task === 'scene') return `Scene badla: naya version v${out.versionNo} bana, render shuru.`;
  return `Naya version v${out.versionNo} bana${out.waitingFor ? ` (render: ${out.waitingFor} ke baad)` : ', render shuru'}.`;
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
  modal('AI muqabla: kaunsa AI behtar likhta hai?', html`<p class="small">Ek hi prompt se ${TASK_TEXT[task] ?? task} dono free AI likhte hain. Aap result dekh kar chuno; JSON, time aur app ke checks har result ke saath. Aapka chuna hua normal raste jaata hai, baaki reference ke liye rakhe rehte hain.</p>${TASK_NOTE[task] ? html`<p class="help">${TASK_NOTE[task]}</p>` : ''}<div data-slot></div>`.toString(), {
    wide: true,
    onClose: () => clearTimeout(timer),
    onMount: (body) => {
      const slot = body.querySelector('[data-slot]');
      const showPlan = async (fresh = plan, ask = '') => {
        mount(slot, html`${task === 'scene' ? sceneAskField(ask) : ''}${planHtml(fresh)}<div class="row"><button class="btn primary" type="button" data-start ${fresh.canRun ? '' : 'disabled'}>Muqabla shuru karo (${fresh.calls} calls, $0)</button></div>`);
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
  return html`<div class="card compare-board"><h3>AI muqabla: scoreboard</h3>
    <p class="small">Studio → Aur options → <strong>AI muqabla</strong> (script, hooks, title), Ideas → Idea inbox → <strong>AI muqabla: 1 idea</strong>, Studio → Script tab mein scene ka <strong>AI muqabla…</strong> aur Community mein comment ka <strong>AI muqabla…</strong>. Ek hi kaam dono free AI se, naam chhupa ke; aap jo chunte ho woh yahan gina jaata hai. Salah ${board.minForAdvice} muqablon ke baad.</p>
    ${board.tasks.map((t) => html`<h4>${t.label}</h4><p class="small"><strong>${t.recommendation}</strong></p>
      ${t.providers.length ? html`<div class="table-wrap"><table><thead><tr><th>AI</th><th>Jeeta</th><th>Haara</th><th>Koi achha nahi</th><th>Avg time</th><th>Fail (muqabla + roz)</th><th>Avg findings</th></tr></thead><tbody>
        ${t.providers.map((p) => html`<tr><td>${p.label}</td><td>${p.wins}</td><td>${p.losses}</td><td>${p.none}</td><td>${secs(p.avgMs)}</td><td>${failText(p)}</td><td>${p.avgFindings ?? '—'}</td></tr>`)}
      </tbody></table></div>` : ''}`)}
  </div>`;
}

export async function scoreboardCard() {
  try {
    return scoreboardHtml(await api('GET', '/api/ai/compare/scoreboard'));
  } catch (err) {
    return html`<div class="card"><p class="small muted">AI muqabla scoreboard abhi nahi khula: ${err.message}</p></div>`;
  }
}
