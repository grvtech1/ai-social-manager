// Voice-first shot cards: saved manual selections, native clip splits and a clearly marked needs-review assembly.
import { api, act, html, mount, modal, toast } from '../lib.js';
import { opsHref } from '../app-links.js';
import { openAssetUpload } from './studio-editor.js';

const seconds = (n) => Number(n).toFixed(2);

function openFlowImport(contentId, done) {
  modal('Import a clip made in Flow', html`
    <p class="small">Download the original MP4 from Flow. Keep its watermark. Importing here copies it into this video; it does not start generation.</p>
    <label class="field"><span>Downloaded clip</span><input name="clip" type="file" accept=".mp4,.mov,.webm"></label>
    <label class="check field small"><input name="rules" type="checkbox"><span>I made this illustrative clip and may use it. It contains no real/famous people, brands or real app screens.</span></label>
    <button class="btn primary" type="button" data-import>Import labelled AI clip</button>`.toString(), {
    onMount(root, close) {
      root.querySelector('[data-import]').onclick = (event) => act(event.currentTarget, async () => {
        const file = root.querySelector('[name=clip]').files[0];
        if (!file || !root.querySelector('[name=rules]').checked) throw new Error('Choose your downloaded clip and confirm its illustration rights');
        const q = new URLSearchParams({ kind: 'ai_video', usage_rights: 'owned', rules_ok: '1', generator: 'Google Veo 3.1', content_id: contentId, filename: file.name });
        await api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'video/mp4' } });
        close(); await done(); toast('AI clip imported. Choose it on the matching shot card.');
      });
    },
  });
}

export async function mountShots(el, detail, refresh, current = () => true) {
  const contentId = detail.item.id;
  let data;
  let stopped = false;
  const active = () => !stopped && current() && el.isConnected;
  const endpoint = `/api/content/${contentId}/shots`;

  async function command(button, value) {
    await act(button, async () => {
      data = await api('POST', `${endpoint}/command`, { rev: data.rev, command: value });
      if (active()) await paint();
    });
  }
  async function load() {
    data = await api('GET', endpoint);
    if (active()) await paint();
  }
  async function paint() {
    if (!active()) return;
    const plan = data.plan;
    const source = plan ? data.narrations.find((n) => n.id === plan.narration.assetId) : null;
    const candidates = data.narrations.filter((n) => !n.blocked);
    const stale = data.stale;
    mount(el, html`<div class="stack">
      <div class="card stack">
        <h3>Shots → one video</h3>
        <p class="small">Choose a measured narration. Split each point into shots as needed, then add real footage or Flow clips. Voice stays continuous.</p>
        <p class="small muted">This first assembly uses whole-frame clips. Presenter split layouts stay in AI Edit. A 10-second point can use 6 + 4-second clips; no repeated filler or slowed voice.</p>
        ${stale ? html`<div class="alert warn">The script changed. This saved shot project needs restarting from its current measured narration.</div>` : ''}
        <label class="field"><span>Measured narration</span><select name="narration">
          <option value="">Choose the matching voice</option>${candidates.map((n) => html`<option value="${n.id}" ${n.id === source?.id || n.selected ? 'selected' : ''}>${n.name}</option>`)}
        </select></label>
        <div class="row"><button class="btn ${plan ? '' : 'primary'}" data-start type="button" ${candidates.length ? '' : 'disabled'}>${plan ? 'Restart from this narration' : 'Start shot project'}</button>
          <button class="btn" data-import-real type="button">Add real footage</button><button class="btn" data-import-flow type="button">Import Flow clip</button><button class="btn ghost" data-reload type="button">Refresh</button></div>
        ${!candidates.length ? html`<div class="alert warn small">No matching measured narration is ready. Generate/select the voice first, or add a file-clock ASR/manual transcript with a measured scene map. This editor never guesses shot times from word counts.</div>` : ''}
        ${data.narrations.filter((n) => n.blocked).map((n) => html`<p class="small muted">${n.name}: ${n.blocked}</p>`)}
        ${source?.url ? html`<div class="transcript-media"><audio controls preload="metadata" src="${source.url}" aria-label="Continuous narration"></audio></div>` : ''}
      </div>
      ${plan ? html`<div class="row small"><span class="badge">Saved revision ${data.rev}</span><span>${seconds(plan.narration.durationSeconds)} s continuous voice</span><span>${plan.shots.length} shots</span></div>
        ${data.issues.length ? html`<details open><summary>${data.issues.filter((i) => i.required).length} required decisions</summary><ul class="small">${data.issues.slice(0, 30).map((i) => html`<li>${i.shotId ? `Shot ${plan.shots.findIndex((s) => s.id === i.shotId) + 1}: ` : ''}${i.message}</li>`)}</ul></details>` : ''}
        ${plan.shots.map((shot, index) => {
          const selected = shot.candidates.find((c) => c.id === shot.candidateId);
          const selectedAsset = selected ? data.assets.find((a) => a.id === selected.assetId) : null;
          const generatedBlocked = ['hook', 'demo'].includes(shot.sceneRole) || ['proof', 'demo'].includes(shot.kind) || shot.timeline.start === 0;
          const available = data.assets.filter((a) => !a.missing && !a.blocked && (!generatedBlocked || !a.generated));
          const spoken = plan.narration.words.filter((w) => w.sceneId === shot.sceneId && w.start < shot.timeline.end && w.end > shot.timeline.start).map((w) => w.text).join(' ');
          return html`<section class="card stack" data-shot="${shot.id}">
            <div class="spread"><h4>Shot ${index + 1} · ${shot.sceneRole}</h4><span class="badge ${selected ? 'warn' : ''}">${selected ? 'selected · needs-review' : 'missing visual'}</span></div>
            <p class="small"><strong>${seconds(shot.timeline.start)}–${seconds(shot.timeline.end)} s</strong> · ${seconds(shot.timeline.end - shot.timeline.start)} s needed</p>
            <p>${spoken}</p>
            ${generatedBlocked ? html`<p class="small">Use the real presenter/screen/source on this point.</p>` : html`<p class="small muted">Illustrative AI clips keep their label and watermark. Generated dialogue stays muted.</p>`}
            ${selectedAsset?.url ? html`<div class="transcript-media"><video controls preload="metadata" src="${selectedAsset.url}#t=${shot.sourceIn},${shot.sourceOut ?? selected.durationSeconds}" aria-label="Selected clip for shot ${index + 1}"></video></div><p class="small">Source ${seconds(shot.sourceIn)}–${seconds(shot.sourceOut ?? selected.durationSeconds)} s; ${selectedAsset.name}</p>` : ''}
            <label class="field"><span>Footage for this shot</span><select name="asset"><option value="">Choose a clip</option>${available.map((a) => html`<option value="${a.id}" ${a.id === selected?.assetId ? 'selected' : ''}>${a.name}${a.generated ? ' · AI illustration' : ' · real footage'}</option>`)}</select></label>
            <div class="row"><label class="field"><span>Source in (s)</span><input name="source-in" type="number" min="0" step="0.01" value="${shot.sourceIn}"></label><button class="btn" data-select type="button" ${stale ? 'disabled' : ''}>Use selected footage</button><button class="btn ghost" data-clear type="button" ${stale || !selected ? 'disabled' : ''}>Clear visual</button></div>
            <div class="row"><label class="field"><span>Split at video time (s)</span><input name="split-at" type="number" min="${seconds(shot.timeline.start)}" max="${seconds(shot.timeline.end)}" step="0.01" value="${seconds(shot.timeline.start + (Math.abs(shot.timeline.end - shot.timeline.start - 10) < 0.05 ? 6 : (shot.timeline.end - shot.timeline.start) / 2))}"></label><button class="btn" data-split type="button" ${stale ? 'disabled' : ''}>Split this shot</button></div>
          </section>`;
        })}
        <div class="card stack"><button class="btn primary" data-assemble type="button" ${data.complete && !stale ? '' : 'disabled'}>Assemble needs-review preview</button>
          <p class="small muted">Uses only selected footage and the existing narration. Saves a separate needs-review derivative; your approved master stays unchanged. Missing required visuals block assembly.</p><div data-assembly-result aria-live="polite"></div></div>` : ''}
      <details class="card"><summary>Direct Veo API status</summary><div data-veo-status class="small">Checking local adapter status…</div></details>
    </div>`);
    el.querySelector('[data-start]').onclick = (event) => act(event.currentTarget, async () => {
      const narrationAssetId = el.querySelector('[name=narration]').value;
      if (!narrationAssetId) throw new Error('Choose a matching measured narration first');
      if (plan && !window.confirm('Restart this saved shot project? Its shot choices will be replaced; the original media and narration stay intact.')) return;
      data = await api('POST', `${endpoint}/start`, { versionId: detail.version.id, narrationAssetId, rev: data.rev });
      if (active()) await paint();
    });
    el.querySelector('[data-reload]').onclick = (event) => act(event.currentTarget, load);
    el.querySelector('[data-import-real]').onclick = () => openAssetUpload(detail.item, load);
    el.querySelector('[data-import-flow]').onclick = () => openFlowImport(contentId, load);
    for (const box of el.querySelectorAll('[data-shot]')) {
      const shotId = box.dataset.shot;
      box.querySelector('[data-select]').onclick = (event) => command(event.currentTarget, { type: 'shot.select', shotId, assetId: box.querySelector('[name=asset]').value, sourceIn: Number(box.querySelector('[name=source-in]').value) });
      box.querySelector('[data-clear]').onclick = (event) => command(event.currentTarget, { type: 'shot.clear', shotId });
      box.querySelector('[data-split]').onclick = (event) => command(event.currentTarget, { type: 'shot.split', shotId, at: Number(box.querySelector('[name=split-at]').value) });
    }
    el.querySelector('[data-assemble]')?.addEventListener('click', (event) => act(event.currentTarget, async () => {
      const result = await api('POST', `${endpoint}/assemble`, { rev: data.rev });
      mount(el.querySelector('[data-assembly-result]'), html`<p>Queued · ${result.job.id}. Track this local assembly in <a href="${opsHref()}">Operations</a>. Its result is a needs-review derivative.</p>`);
      toast('Assembly queued. No generation started.');
      if (typeof refresh === 'function') await refresh();
    }));
    try {
      const status = await api('GET', `/api/content/${contentId}/veo`);
      if (!active()) return;
      mount(el.querySelector('[data-veo-status]'), html`<p>${status.enabled ? 'Official adapter configured. Each exact generation still needs its own current estimate and authorization.' : 'Direct generation is off. Use the current Flow/import route.'}</p>
        ${status.reasons?.map((reason) => html`<p>${reason.message}</p>`)}
        ${status.attempts?.map((a) => html`<div class="card"><strong>${a.shotId}</strong> · ${a.status}${a.lastError ? html`<p>${a.lastError.message}</p>` : ''}${a.candidate?.url ? html`<a href="${a.candidate.url}" target="_blank" rel="noopener">Review candidate</a>` : ''}</div>`)}`);
    } catch (err) {
      if (active()) mount(el.querySelector('[data-veo-status]'), html`<p>${err.message}</p>`);
    }
  }
  try { await load(); } catch (err) { if (current()) mount(el, html`<div class="alert danger">${err.message}</div>`); }
  return () => { stopped = true; };
}
