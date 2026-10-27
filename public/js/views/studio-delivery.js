import { api, act, html, mount } from '../lib.js';

const describe = (value) => typeof value === 'string' ? value : value === null ? 'Default' : String(value);
export async function mountDelivery(el, detail, refresh, current = () => true) {
  const id = detail.item.id;
  const endpoint = `/api/content/${encodeURIComponent(id)}/editor`;
  let formats, delivery, stopped = false, timer = null;
  const active = () => !stopped && current() && el.isConnected;
  async function load() {
    [formats, delivery] = await Promise.all([api('GET', `${endpoint}/formats`), api('GET', `${endpoint}/delivery`)]);
    if (active()) paint();
  }
  function paint() {
    if (!active()) return;
    clearTimeout(timer);
    mount(el, html`<section class="stack" aria-label="Formats and delivery">
      <div class="card"><h3>Start with a format</h3><p class="small">Inspect the proposed changes, choose the ones you want and save them to the draft. Narration, facts, presenter identity and sources stay unchanged. Apply the draft in Edit room when ready.</p>
      ${formats.stale ? html`<div class="alert warn">A newer applied version is available. Reset or inspect the draft before applying a format.</div>` : ''}
      ${formats.formats.map((format) => html`<details class="card" data-format="${format.id}"><summary><strong>${format.name}</strong></summary><p>${format.description}</p><ul class="small">${format.requirements.map((r) => html`<li>${r.met ? '✓' : 'Needed:'} ${r.text}</li>`)}</ul>
      ${format.changes.length ? html`${format.changes.map((change) => html`<label class="check"><input type="checkbox" data-format-change value="${change.id}" checked><span><strong>${change.label}</strong><span class="help">${describe(change.before)} → ${describe(change.after)}. ${change.reason}</span></span></label>`)}<button type="button" class="btn" data-format-apply="${format.id}" ${formats.stale || format.requirements.some((r) => !r.met) ? 'disabled' : ''}>Save selected changes to draft</button>` : html`<p class="help">These settings already match this format.</p>`}</details>`)}
      </div>
      <div class="card"><h3>Delivery frames</h3><p class="small">Create a square or landscape copy of the full rendered video. This keeps the complete master centred on a light background; it does not recompose individual shots. Captions and watermarks remain in the picture.</p><p class="help">Changed framing needs a new visual review. These derivatives do not inherit publication approval and are never published automatically.</p>
      ${delivery.render ? html`<label class="field"><span>Output frame</span><select name="delivery-aspect"><option value="9:16">9:16 · 1080 × 1920</option><option value="1:1">1:1 · 1080 × 1080</option><option value="16:9">16:9 · 1920 × 1080</option></select></label><button class="btn" data-delivery-create type="button">Make needs-review copy</button>` : html`<p class="help">Make the current version's full render first.</p>`}
      ${delivery.jobs.filter((j) => ['queued', 'running', 'failed', 'paused'].includes(j.status)).map((j) => html`<p class="small">${j.aspectRatio} · ${j.status}${j.last_error ? html` · ${j.last_error}` : ''}</p>`)}
      ${delivery.outputs.map((out) => html`<div class="card"><strong>${out.aspectRatio} · needs-review${out.current ? '' : ' · earlier render'}</strong><p class="help">Whole master preserved. This is a candidate for your review.</p><video class="preview-play" controls playsinline preload="metadata" src="${out.videoUrl}"></video><div class="row small"><a href="${out.videoUrl}" target="_blank" rel="noopener">Open video</a>${out.srtUrl ? html`<a href="${out.srtUrl}" target="_blank" rel="noopener">SRT</a>` : ''}${out.vttUrl ? html`<a href="${out.vttUrl}" target="_blank" rel="noopener">VTT</a>` : ''}<a href="${out.manifestUrl}" target="_blank" rel="noopener">Delivery manifest</a></div></div>`)}
      </div></section>`);
    el.querySelectorAll('[data-format-apply]').forEach((button) => { button.onclick = () => act(button, async () => {
      const section = button.closest('[data-format]');
      const selectedChangeIds = [...section.querySelectorAll('[data-format-change]:checked')].map((n) => n.value);
      await api('POST', `${endpoint}/formats/apply`, { rev: formats.rev, formatId: button.dataset.formatApply, selectedChangeIds });
      await load();
    }, 'Selected changes saved to draft. Apply in Edit room to render them.'); });
    const make = el.querySelector('[data-delivery-create]');
    if (make) make.onclick = () => act(make, async () => {
      await api('POST', `${endpoint}/delivery`, { versionId: delivery.versionId, renderId: delivery.render.id, aspectRatio: el.querySelector('[name=delivery-aspect]').value });
      await load();
    }, 'Local delivery copy queued');
    if (delivery.jobs.some((j) => ['queued', 'running'].includes(j.status))) timer = setTimeout(() => load().catch(() => {}), 5000);
  }
  await load();
  return () => { stopped = true; clearTimeout(timer); el.querySelectorAll('video').forEach((v) => v.pause()); };
}
