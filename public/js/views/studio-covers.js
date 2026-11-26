// Studio → Cover: covers made from his original clip (his face stays the real pixels; only the background, words
// and topic picture are designed), shown about the size people see them, and the one he chooses. Only a cover he
// chooses is ever sent to YouTube or Instagram.
import { api, act, html, mount, toast, field, fmtDate } from '../lib.js';
import { inboxHref } from '../app-links.js';
import { canCoverFromFace } from '../can-do.js';

const LOOKS = Object.freeze({ pro: 'Pro (clean, topic colour)', blast: 'Blast (rays, yellow word, red ring)', depth: 'Depth (big word behind you)' });
const PROPS = Object.freeze([
  { value: '', label: 'None' },
  { value: 'chat', label: 'Chat window' },
  { value: 'card', label: 'Bank card' },
  { value: 'paper', label: 'Paper: FAKE' },
  { value: 'robot', label: 'AI robot' },
  { value: 'phone', label: 'Phone' },
  { value: 'money', label: '₹ coins' },
  { value: 'lock', label: 'Padlock' },
]);

const cell = (c, { run, chosen, locked = false }) => html`
  <div class="cover-cell ${chosen ? 'chosen' : ''}">
    <a href="${c.url}" target="_blank" rel="noopener" title="Open full size"><img src="${c.url}" alt="Cover ${c.id}" loading="lazy"></a>
    <div class="small"><strong>${c.id}</strong> · ${c.look}${c.t !== undefined ? html` <span class="muted">@ ${c.t}s</span>` : ''}</div>
    ${c.issues.length ? html`<div class="help cover-issue">${c.issues.join(' · ')}</div>` : ''}
    ${chosen ? html`<span class="badge good">chosen</span>` : locked ? '' : html`<button class="btn sm" type="button" data-choose="${c.id}" data-run="${run}">Use this cover</button>`}
  </div>`;

/** The Cover tab for content detail `d` (render, version) with its recent `jobs`. */
export async function mountCovers(body, d, jobs, refresh, stillShown = () => true) {
  const r = d.render;
  if (!r || r.status !== 'succeeded') {
    mount(body, html`<div class="empty">Render the video first: covers are made from its clip.</div>`);
    return;
  }
  let data;
  try {
    data = await api('GET', `/api/renders/${r.id}/covers`);
  } catch (err) {
    if (!stillShown()) return;
    mount(body, html`<div class="alert warn"><span>${err.message}${err.hint ? html`<div class="help">${err.hint}</div>` : ''}</span></div>`);
    return;
  }
  if (!stillShown()) return; // another tab was chosen while the covers loaded
  const latest = data.runs[0];
  const coverJobs = (jobs ?? []).filter((j) => j.type === 'content.covers');
  const running = coverJobs.some((j) => ['queued', 'running'].includes(j.status));
  const failed = coverJobs[0]?.status === 'failed' ? coverJobs[0] : null;
  const isChosen = (run, id) => data.chosen?.run === run && data.chosen?.id === id;
  const state = d.item?.state;
  const publishing = state === 'uploading';
  const approved = ['approved', 'scheduled'].includes(state);
  const reusable = Boolean(latest?.reusable);
  const presenterMode = d.version?.package?.presenter?.mode;
  const coverGuard = canCoverFromFace(presenterMode);
  mount(body, html`
    ${!coverGuard.ok ? html`<div class="alert info small"><span>${coverGuard.reason} ${coverGuard.fix}.</span></div>` : ''}
    <p class="small">Covers are made from your original clip: your face stays the real pixels; the background, words and topic picture are designed. Pick the one <em>you</em> would click at this size. Only a cover you choose goes to YouTube or Instagram, and you approve it together with the video.</p>
    ${publishing ? html`<div class="alert info"><span>This video is being published right now: its cover stays as it is until the upload finishes.</span></div>` : ''}
    ${approved ? html`<div class="alert warn"><span>This video is approved. If you change its cover now, publishing waits until you approve again (no new render is needed).</span></div>` : ''}
    ${data.chosen ? html`<div class="alert good"><span>Chosen: <strong>${data.chosen.id}</strong> (${data.chosen.look}) · ${fmtDate(data.chosen.chosenAt)}. Export, Telegram and publishing use it.</span>${publishing ? '' : html`<button class="btn sm ghost" type="button" data-clear>Use the automatic cover</button>`}</div>` : ''}
    ${!data.chosen && data.carriedFrom ? html`<div class="alert info"><span>Cover carried from the previous render${data.carriedFrom.versionNo != null ? ` (v${data.carriedFrom.versionNo})` : ''} — same choice applied. To change it, make a new cover.</span></div>` : ''}
    <form class="cover-form">
      ${field({ label: 'Cover line', name: 'line', value: latest?.line ?? d.version.package.cover.text, help: 'Two to five words. Put *stars* around the one word to colour, e.g. ChatGPT *MISSED* it?' })}
      <div class="row">
        ${field({ label: 'Badge (optional)', name: 'badge', value: latest?.badge ?? '', help: 'Up to 14 letters, e.g. 1 FIX or 3 CHECKS' })}
        ${field({ label: 'Topic picture', name: 'prop', type: 'select', value: latest?.prop ?? '', options: PROPS })}
        ${field({ label: 'Frames to try', name: 'frames', type: 'select', value: '3', options: ['2', '3', '4'] })}
      </div>
      <div class="row small">${Object.entries(LOOKS).map(([k, label]) => html`<label class="check"><input type="checkbox" name="look" value="${k}" checked> <span>${label}</span></label>`)}</div>
      ${reusable ? html`<label class="check small"><input type="checkbox" name="same" checked> <span>Same frames as the latest covers: only the words, badge or picture change (a few seconds)</span></label>` : ''}
      <button class="btn primary" type="button" data-make ${running ? 'disabled' : ''}>${running ? 'Making covers…' : 'Make covers'}</button>
      <span class="help">New frames from your clip take a few minutes on this PC (about 4 for a long clip) and need the Python with MediaPipe named as pythonExe in data\\local-tools.json. Cover ke baare mein sawaal? <a href="${inboxHref()}">Community → DM</a></span>
    </form>
    ${failed ? html`<div class="alert danger"><span>Last try failed: ${failed.last_error}</span></div>` : ''}
    ${latest ? html`
      <h3>Latest covers <span class="muted small">"${latest.line}" · from ${latest.take}${latest.avatar ? ' · AI avatar label on each' : ''}</span></h3>
      <div class="cover-grid">${latest.candidates.map((c) => cell(c, { run: latest.run, chosen: isChosen(latest.run, c.id), locked: publishing }))}</div>` : html`<div class="empty">No covers yet for this render.</div>`}
    ${data.runs.length > 1 ? html`<details><summary>Earlier covers (${data.runs.length - 1})</summary>${data.runs.slice(1).map((run) => html`
      <p class="small muted">"${run.line}" · ${fmtDate(run.createdAt)}</p>
      <div class="cover-grid">${run.candidates.map((c) => cell(c, { run: run.run, chosen: isChosen(run.run, c.id), locked: publishing }))}</div>`)}</details>` : ''}`);

  // Enter in a text box would submit the form and reload the page: the button does the work.
  const coverForm = body.querySelector('.cover-form');
  if (coverForm) coverForm.onsubmit = (e) => e.preventDefault();
  body.querySelector('[data-make]')?.addEventListener('click', (e) => {
    const form = body.querySelector('.cover-form');
    const looks = [...form.querySelectorAll('[name=look]:checked')].map((b) => b.value);
    if (!looks.length) {
      toast('Pick at least one look', 'bad');
      return;
    }
    const same = Boolean(form.querySelector('[name=same]')?.checked && latest?.reusable);
    act(e.currentTarget, async () => {
      await api('POST', `/api/renders/${r.id}/covers`, {
        line: form.querySelector('[name=line]').value, badge: form.querySelector('[name=badge]').value,
        prop: form.querySelector('[name=prop]').value, frames: Number(form.querySelector('[name=frames]').value), looks,
        ...(same ? { from: latest.run } : {}),
      });
      await refresh();
    }, same ? 'New words on the same frames: ready in a few seconds' : 'Making covers: they appear here in a few minutes');
  });
  body.querySelectorAll('[data-choose]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('PUT', `/api/renders/${r.id}/cover`, { run: b.dataset.run, id: b.dataset.choose });
      await refresh();
    }, 'Cover chosen');
  });
  body.querySelector('[data-clear]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    await api('DELETE', `/api/renders/${r.id}/cover`);
    await refresh();
  }, 'Back to the automatic cover (it is never uploaded)'));
}
