// Studio → Aur options → AI clips: free AI B-roll made by an open model on the Kaggle account for AI clips
// (src/cloud/ai-clips.js). Tick the points, write what each one shows, and Kaggle makes the clips; they come back as
// AI-generated clips of their points in one new version (always labelled). The opening, demos and points with a real
// clip are never offered.
import { api, act, html, modal, toast, webUrl } from '../lib.js';

const STATUS = Object.freeze({
  queued: 'waiting to send', uploading: 'sending the shots', processing: 'Kaggle is getting ready', running: 'Kaggle is making the clips',
  importing: 'bringing the clips home', done: 'done', failed: 'failed', cancelled: 'cancelled',
});
const SHAPE = Object.freeze({ portrait: '9:16 full screen', landscape: '16:9 half screen', square: 'square, fills the half screen' });

function pointRow(p, engineKey) {
  const minutes = p.minutesByEngine?.[engineKey] ?? p.gpuMinutes;
  const meta = `${SHAPE[p.shape] ?? p.shape} · ${p.seconds} s · ${p.size} · about ${minutes} min of GPU`;
  if (p.blocked) {
    return html`<li class="aiclip-point" data-blocked><label class="field check"><input type="checkbox" disabled><span><strong>Point ${p.n}</strong> <span class="muted small">(${p.role})</span><div class="help">${p.blocked}</div></span></label></li>`;
  }
  return html`<li class="aiclip-point">
    <label class="field check"><input type="checkbox" data-point="${p.sceneId}" ${p.suggested ? html`checked` : ''}><span><strong>Point ${p.n}</strong> <span class="muted small">(${p.role})</span>${p.suggested ? html` <span class="badge info">suggested</span>` : ''}${p.fact ? html` <span class="badge warn">says a sourced fact</span>` : ''}${p.clip === 'ai' ? html` <span class="badge">has an AI clip: a new one replaces it</span>` : ''}<div class="help">“${p.said}”</div></span></label>
    <label class="field"><span>What we see <span class="muted small">(${meta})</span></span><textarea data-shot="${p.sceneId}" rows="2" maxlength="600" placeholder="Who or what, doing what, where. This point is about: ${p.hint}">${p.shot}</textarea></label>
  </li>`;
}

function runRow(r) {
  const url = webUrl(r.kernelUrl);
  return html`<li class="aiclip-run">
    <div class="row"><span class="badge ${r.status === 'failed' ? 'bad' : r.status === 'done' ? 'good' : 'info'}">${STATUS[r.status] ?? r.status}</span>
      <span class="small">points ${r.points.join(', ')} · ${r.engine}${r.owner ? ` · on ${r.owner}` : ''}</span>
      ${url ? html`<a class="small" href="${url}" target="_blank" rel="noopener">Kaggle notebook</a>` : ''}
      ${r.cancellable ? html`<button class="btn sm ghost" data-cancel="${r.id}" type="button">Cancel</button>` : ''}</div>
    ${r.error ? html`<div class="alert danger small"><span>${r.error}</span></div>` : ''}
    ${r.attached.length ? html`<div class="small">Attached to point(s) ${r.attached.join(', ')}: a new version renders now.</div>` : ''}
    ${r.skipped.map((s) => html`<div class="small muted">Not attached: ${s}</div>`)}
    ${r.failed.map((s) => html`<div class="small muted">Not made: ${s}</div>`)}
    ${r.note ? html`<div class="small">${r.note}</div>` : ''}
    ${r.cleanupPending.map((s) => html`<div class="alert warn small"><span>${s}</span></div>`)}
  </li>`;
}

export async function openAiClips(item, refresh) {
  const d = await api('GET', `/api/content/${item.id}/ai-clips`);
  const a = d.account;
  const busy = d.runs.some((r) => !['done', 'failed', 'cancelled'].includes(r.status));
  const who = a.owner ?? (a.configured ? `account ${a.slot}` : null);
  const close = modal('AI clips (free, on Kaggle)', html`
    <p class="small">An open video model, ${d.engine.label}, makes a short clip for each point you tick, on your Kaggle account's free GPU. Only the shot text you write goes to Kaggle: never your recordings, face, voice or script. The clips come back labelled <strong>AI-generated</strong> and are attached in one new version. Real footage first: the opening, demos and points with a real clip are not offered.</p>
    ${who ? html`<p class="small">Kaggle account for AI clips: <strong>${who}</strong> · ${a.minutes} of ${a.budgetMinutes} GPU minutes used this week${a.fellBack ? ' (the chosen account has no token, so account 1 is used)' : ''}.</p>` : html`<div class="alert warn small"><span>No Kaggle token is saved: add one in Setup → Secrets.</span></div>`}
    ${d.locked ? html`<div class="alert info small"><span>This video is ${d.locked}: edit the script first (a new version) to add AI clips.</span></div>` : ''}
    ${busy ? html`<div class="alert info small"><span>Clips for this video are being made (below). You can close this window: they arrive by themselves.</span></div>` : ''}
    <label class="field"><span>Model</span><select name="engine">${d.engines.map((e) => html`<option value="${e.key}" ${e.key === d.engine.key ? html`selected` : ''}>${e.label}</option>`)}</select><div class="help" data-engine-note></div></label>
    <ul class="aiclip-points">${d.points.map((p) => pointRow(p, d.engine.key))}</ul>
    <p class="small" data-estimate></p>
    <button class="btn primary" data-go type="button" ${d.locked || busy || !who ? html`disabled` : ''}>Make clips</button>
    ${d.runs.length ? html`<h3>Runs</h3><ul class="aiclip-runs">${d.runs.map(runRow)}</ul>` : ''}`.toString(), {
    wide: true,
    onMount: (m) => {
      const engineSel = m.querySelector('[name=engine]');
      const engines = Object.fromEntries(d.engines.map((e) => [e.key, e]));
      const ticked = () => [...m.querySelectorAll('[data-point]')].filter((c) => c.checked).map((c) => c.dataset.point);
      const update = () => {
        const e = engines[engineSel.value];
        // An engine with its own note (e.g. Wan, which has a measured T4 result) shows that note.
        // The generic on-trial text is only for engines that have trial:true but no measured note yet.
        m.querySelector('[data-engine-note]').textContent = (e.trial && !e.note) ? 'On trial: not tested on the free T4 yet. The first run shows whether it fits; it may stop with "out of memory".' : `${e.note ? `${e.note} ` : ''}Licence: ${e.license}.`;
        const ids = ticked();
        const minutes = d.setupMinutes + ids.reduce((sum, id) => sum + (d.points.find((p) => p.sceneId === id)?.minutesByEngine?.[e.key] ?? 0), 0);
        m.querySelector('[data-estimate]').textContent = ids.length
          ? `${ids.length} clip${ids.length === 1 ? '' : 's'}: about ${minutes} min of Kaggle GPU (setup included; one run may take up to ${d.maxMinutes} min, at most ${d.maxPerRun} clips).`
          : 'Tick the points that should get a clip.';
      };
      engineSel.onchange = update;
      m.querySelectorAll('[data-point]').forEach((c) => { c.onchange = update; });
      update();
      m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
        const points = ticked().map((sceneId) => ({ sceneId, shot: m.querySelector(`[data-shot="${CSS.escape(sceneId)}"]`)?.value ?? '' }));
        if (!points.length) throw new Error('Tick at least one point');
        await api('POST', `/api/content/${item.id}/ai-clips`, { points, engine: engineSel.value });
        close();
        await refresh();
      }, 'Sent to Kaggle: the clips arrive by themselves (Studio → Aur options → AI clips shows the run)');
      m.querySelectorAll('[data-cancel]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/ai-clips/${encodeURIComponent(b.dataset.cancel)}/cancel`);
          close();
          toast('Cancelled: the Kaggle files are deleted in a moment');
          await openAiClips(item, refresh);
        });
      });
    },
  });
}
