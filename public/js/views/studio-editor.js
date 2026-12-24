import { api, act, html, modal, field, esc, toast } from '../lib.js';
import { openingLine } from '../opening-line.js';
import { screenPanel } from './screen-panel.js';
import { openScreenRecorder } from './screen-recorder.js';

// Only a browser that can capture a screen shows the recorder (phone browsers cannot; the laptop's Chrome can).
const canRecordScreen = () => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

const MEDIA_LABELS = ['Real screen recording', 'Real screenshot', 'Illustration', 'AI-generated illustration'];
// How a screen recording longer than its narration is fitted (see render.js planRecording).
const FIT_OPTIONS = [
  { value: '', label: 'Automatic (speed up to 3×, else cut)' },
  { value: 'speed', label: 'Speed up to fit (max 3×)' },
  { value: 'extend', label: 'Show it all: hold the scene longer (max +25 s)' },
  { value: 'trim', label: 'Cut to the narration length' },
];
const MEDIA_EXTRA_KEYS = ['fit', 'clipStart'];

const visualKeys = (visual) => [...new Set([...Object.keys(visual), ...(visual.type === 'media' ? MEDIA_EXTRA_KEYS : [])])].filter((k) => k !== 'type');

function visualFields(visual, si) {
  return visualKeys(visual).map((k) => {
    const v = visual[k];
    const name = `scene.${si}.visual.${k}`;
    if (Array.isArray(v)) return field({ label: `${k} (one per line)`, name, type: 'textarea', value: v.join('\n'), attrs: 'data-type="lines" rows="3"' });
    if (k === 'label' && visual.type === 'media') return field({ label: 'Label shown on screen', name, type: 'select', value: v, options: MEDIA_LABELS });
    if (k === 'assetId') return html`<input type="hidden" name="${name}" value="${v}"><p class="small muted">Asset: ${v}</p><div data-sp="${v}"></div>`;
    if (k === 'fit') return field({ label: 'If the recording is longer than the narration', name, type: 'select', value: v ?? '', options: FIT_OPTIONS });
    if (k === 'clipStart') return field({ label: 'Start the recording at (seconds)', name, type: 'number', value: v ?? '', attrs: 'data-type="number" min="0" step="0.5"' });
    return field({ label: k, name, value: v ?? '' });
  });
}

export async function openEditor(d, refresh) {
  const pkg = structuredClone(d.version.package);
  const assets = (await api('GET', `/api/assets?content_id=${d.item.id}`)).filter((a) => ['screenshot', 'screen_recording', 'image', 'generated_image'].includes(a.kind));
  const body = html`
    <form id="editor" class="stack">
      <p class="small muted">Saving creates version ${d.versions.length + 1}. Any approval is revoked and the video is re-rendered (reused if only metadata changed), then re-checked.</p>
      <details open><summary><strong>Hooks</strong></summary>
        ${pkg.hooks.map((h, i) => html`<div class="grid g3">${field({ label: `Hook ${i + 1}`, name: `hook.${i}.text`, value: h.text })}${field({ label: 'Angle', name: `hook.${i}.angle`, type: 'select', value: h.angle, options: ['question', 'outcome', 'myth', 'contrast', 'news', 'mistake'] })}${field({ label: 'Rationale', name: `hook.${i}.rationale`, value: h.rationale })}</div>`)}
        ${field({ label: 'Recommended hook (opens the video)', name: 'recommendedHook', type: 'select', value: pkg.recommendedHook, options: [0, 1, 2].map((i) => ({ value: i, label: `Hook ${i + 1}` })), attrs: 'data-type="number"' })}
      </details>
      <details open><summary><strong>Scenes</strong></summary>
        ${pkg.scenes.map((s, si) => html`<div class="card"><div class="spread"><strong>Scene ${si + 1} · ${s.role} · ${s.visual.type}</strong>${si > 0 && s.role !== 'cta' ? html`<label class="check small"><input type="checkbox" name="scene.${si}.remove"> remove</label>` : ''}</div>
          ${si === 0 ? html`<p class="small muted">Changes only when you change the recommended hook above.</p>` : field({ label: 'Narration', name: `scene.${si}.narration`, type: 'textarea', value: s.narration, attrs: 'rows="2"' })}
          ${visualFields(s.visual, si)}
          ${!['media', 'code', 'cta'].includes(s.visual.type) && s.role !== 'hook' ? html`<label class="check small"><input type="checkbox" name="scene.${si}.toCode"> Show as a terminal/code card (monospace; start command lines with "$ ", comments with "# "; edit the lines after saving)</label>` : ''}</div>`)}
        ${assets.length ? html`<div class="card"><strong>Insert a real media scene before the takeaway</strong>
          ${field({ label: 'Asset', name: 'insert.assetId', type: 'select', value: '', options: [{ value: '', label: '— none —' }, ...assets.map((a) => ({ value: a.id, label: `${a.kind}: ${a.original_name}${a.privacy_checked ? '' : ' (privacy not checked yet)'}` }))] })}
          ${field({ label: 'Label shown on screen', name: 'insert.label', type: 'select', value: 'Real screen recording', options: MEDIA_LABELS })}
          ${field({ label: 'Narration for this scene', name: 'insert.narration', type: 'textarea', attrs: 'rows="2"' })}
          ${field({ label: 'Caption under the media (optional)', name: 'insert.caption' })}
          ${field({ label: 'If the recording is longer than the narration', name: 'insert.fit', type: 'select', value: '', options: FIT_OPTIONS })}</div>` : html`<p class="small muted">Upload a screen recording or screenshot (Add narration / media) to insert a real demonstration.</p>`}
      </details>
      <details><summary><strong>CTA, cover, disclosures</strong></summary>
        <div class="grid g2">${field({ label: 'CTA text (spoken at the end)', name: 'cta.text', value: pkg.cta.text })}${field({ label: 'CTA type', name: 'cta.action', type: 'select', value: pkg.cta.action, options: ['follow', 'subscribe', 'comment', 'save', 'share'] })}</div>
        ${field({ label: 'Cover text', name: 'cover.text', value: pkg.cover.text })}
        ${field({ label: 'Narration uses a synthetic voice', name: 'disc.syntheticVoice', type: 'checkbox', value: pkg.disclosures.syntheticVoice })}
        ${field({ label: 'Contains AI-generated images', name: 'disc.aiGeneratedVisuals', type: 'checkbox', value: pkg.disclosures.aiGeneratedVisuals })}
        ${field({ label: 'Paid partnership / sponsorship (leave empty if none)', name: 'disc.sponsorship', value: pkg.disclosures.sponsorship ?? '' })}
      </details>
      <details><summary><strong>YouTube</strong></summary>
        ${field({ label: 'Title (≤ 100)', name: 'yt.title', value: pkg.platforms.youtube.title, attrs: 'maxlength="100"' })}
        ${field({ label: 'Description', name: 'yt.description', type: 'textarea', value: pkg.platforms.youtube.description, attrs: 'rows="8"' })}
        ${field({ label: 'Tags (comma separated)', name: 'yt.tags', value: pkg.platforms.youtube.tags.join(', '), attrs: 'data-type="csv"' })}
        ${field({ label: 'Altered or synthetic content (realistic depiction of real people, places or events)', name: 'yt.containsSyntheticMedia', type: 'checkbox', value: pkg.platforms.youtube.containsSyntheticMedia })}
      </details>
      <details><summary><strong>Instagram</strong></summary>
        ${field({ label: 'Caption (≤ 2200)', name: 'ig.caption', type: 'textarea', value: pkg.platforms.instagram.caption, attrs: 'rows="8" maxlength="2200"' })}
        ${field({ label: 'Hashtags (space separated)', name: 'ig.hashtags', value: pkg.platforms.instagram.hashtags.join(' ') })}
        ${field({ label: 'Request Instagram\'s "AI info" label', name: 'ig.isAiGenerated', type: 'checkbox', value: pkg.platforms.instagram.isAiGenerated })}
      </details>
      <details><summary><strong>Advanced: raw JSON</strong> <span class="small muted">(if you change this box, it replaces everything above)</span></summary>
        <textarea name="__raw" rows="14" spellcheck="false">${JSON.stringify(pkg, null, 2)}</textarea>
      </details>
      <details><summary><strong>Preview scene range</strong> <span class="small muted">(accurate render of selected scenes at preview size — no approval)</span></summary>
        <div class="card" id="range-preview-panel">
          <p class="small muted">Select a range of scenes and click Preview to render only those scenes from your current draft. This is an accurate composition, not a crop. It never counts as approval.</p>
          <div class="grid g2">
            <label class="field"><span>From scene</span><select id="range-from">${pkg.scenes.map((s, i) => `<option value="${i}">Scene ${i + 1} · ${s.role}</option>`).join('')}</select></label>
            <label class="field"><span>To scene</span><select id="range-to">${pkg.scenes.map((s, i) => `<option value="${i}" ${i === pkg.scenes.length - 1 ? 'selected' : ''}>Scene ${i + 1} · ${s.role}</option>`).join('')}</select></label>
          </div>
          <button class="btn" type="button" id="range-preview-btn">Preview range (draft-range-render)</button>
          <p class="small" id="range-preview-status" hidden></p>
          <video id="range-preview-video" controls playsinline preload="metadata" hidden class="range-preview-video range-preview-video--modal" aria-label="Range preview (draft composition)"></video>
        </div>
      </details>
      ${field({ label: 'Change note', name: 'note', value: 'Edited in the studio' })}
      <button class="btn primary" type="submit">Save new version</button>
    </form>`;
  let pollTimer = null; // timer ID for the studio-editor range-preview poll
  const close = modal('Edit script & metadata', body.toString(), {
    onClose: () => { clearTimeout(pollTimer); pollTimer = null; },
    onMount: (root) => {
      // Screen panels for screen-recording assets shown in media scenes.
      const srIds = new Set(assets.filter((a) => a.kind === 'screen_recording').map((a) => a.id));
      root.querySelectorAll('[data-sp]').forEach((el) => {
        if (srIds.has(el.dataset.sp)) screenPanel(el, el.dataset.sp, { onChange: () => {} });
      });
      // Range preview: dropdowns change state only (0 renders); button-click is the explicit action
      const rangeBtn = root.querySelector('#range-preview-btn');
      if (rangeBtn) {
        rangeBtn.onclick = () => act(rangeBtn, async () => {
          clearTimeout(pollTimer); pollTimer = null; // cancel any stale poll from a previous click
          const sceneFrom = Number(root.querySelector('#range-from').value);
          const sceneTo = Number(root.querySelector('#range-to').value);
          if (sceneTo < sceneFrom) throw new Error('To scene must be ≥ From scene');
          const status = root.querySelector('#range-preview-status');
          const video = root.querySelector('#range-preview-video');
          status.textContent = 'Queuing range preview…'; status.hidden = false; video.hidden = true;
          const r = await api('POST', `/api/content/${d.item.id}/editor/range-draft`, { versionId: d.version.id, sceneFrom, sceneTo });
          status.textContent = `Job queued (id: ${r.job?.id}). The render will appear here when ready.`;
          // Poll until the job reaches a terminal state; timer is cleared by onClose if the modal is dismissed
          const poll = async () => {
            try {
              const j = await api('GET', `/api/jobs/${r.job.id}`).catch(() => null);
              if (!j) { status.textContent = 'Range preview ready (reload the studio to see it).'; return; }
              if (j.status === 'succeeded' && j.result?.url) { video.src = j.result.url; video.hidden = false; status.textContent = `draft-range-render ✓ scenes ${sceneFrom + 1}–${sceneTo + 1}`; /* terminal — no more setTimeout */ }
              else if (['failed', 'cancelled'].includes(j.status)) { status.textContent = `Range preview failed: ${j.error ?? 'unknown error'}`; /* terminal — no more setTimeout */ }
              else { pollTimer = setTimeout(poll, 2000); }
            } catch { status.textContent = 'Range preview ready (reload the studio to see it).'; }
          };
          pollTimer = setTimeout(poll, 2000);
        });
      }
      const form = root.querySelector('#editor');
      const rawOriginal = form.querySelector('[name=__raw]').value;
      form.onsubmit = (e) => {
        e.preventDefault();
        act(form.querySelector('[type=submit]'), async () => {
          const next = buildPackage(form, pkg, rawOriginal);
          const r = await api('PUT', `/api/content/${d.item.id}/package`, { package: next, note: form.querySelector('[name=note]').value });
          close();
          toast(`Saved v${r.versionNo}. Re-rendering and re-checking…`);
          await refresh();
        });
      };
    },
  });
}

import { toCodeCard } from '../code-card.js';

function val(form, name) {
  const el = form.querySelector(`[name="${CSS.escape(name)}"]`);
  if (!el) return undefined;
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.type === 'lines') return el.value.split('\n').map((x) => name.endsWith('.visual.lines') ? x.trimEnd() : x.trim()).filter(x => x.trim());
  if (el.dataset.type === 'csv') return el.value.split(',').map((x) => x.trim()).filter(Boolean);
  if (el.dataset.type === 'number') return Number(el.value);
  return el.value;
}

function buildPackage(form, original, rawOriginal) {
  const rawNow = form.querySelector('[name=__raw]').value;
  if (rawNow !== rawOriginal) {
    try {
      return JSON.parse(rawNow);
    } catch (err) {
      throw new Error(`Raw JSON is invalid: ${err.message}`);
    }
  }
  const p = structuredClone(original);
  p.hooks = p.hooks.map((h, i) => ({ text: val(form, `hook.${i}.text`).trim(), angle: val(form, `hook.${i}.angle`), rationale: val(form, `hook.${i}.rationale`).trim() || 'Edited' }));
  p.recommendedHook = val(form, 'recommendedHook');
  let scenes = p.scenes.map((s, si) => {
    const visual = { type: s.visual.type };
    for (const k of visualKeys(s.visual)) visual[k] = val(form, `scene.${si}.visual.${k}`);
    for (const k of Object.keys(visual)) if (visual[k] === '' && !['headline', 'heading', 'text', 'value', 'label'].includes(k)) delete visual[k];
    if (visual.type === 'media' && !(visual.clipStart > 0)) delete visual.clipStart;
    const shown = val(form, `scene.${si}.toCode`) ? toCodeCard(visual) : visual;
    return { ...s, narration: si === 0 ? openingLine(original, p.hooks, p.recommendedHook) : val(form, `scene.${si}.narration`).trim(), visual: shown, remove: val(form, `scene.${si}.remove`) };
  }).filter((s) => !s.remove).map(({ remove, ...s }) => s);
  const assetId = val(form, 'insert.assetId');
  if (assetId) {
    const narration = (val(form, 'insert.narration') ?? '').trim();
    if (!narration) throw new Error('Write the narration for the new media scene');
    const at = Math.max(1, scenes.findIndex((s) => s.role === 'takeaway'));
    const media = { id: `m${Date.now().toString(36).slice(-6)}`, role: 'demo', narration, visual: { type: 'media', assetId, label: val(form, 'insert.label'), ...(val(form, 'insert.caption') ? { caption: val(form, 'insert.caption') } : {}), ...(val(form, 'insert.fit') ? { fit: val(form, 'insert.fit') } : {}) }, claimIds: [] };
    scenes = [...scenes.slice(0, at), media, ...scenes.slice(at)];
  }
  p.scenes = scenes;
  p.cta = { text: val(form, 'cta.text').trim(), action: val(form, 'cta.action') };
  p.cover = { text: val(form, 'cover.text').trim() };
  const usedClaims = new Set(scenes.flatMap((s) => s.claimIds));
  p.claims = p.claims.filter((c) => usedClaims.has(c.id) || c.type === 'advice');
  p.disclosures = { ...p.disclosures, syntheticVoice: val(form, 'disc.syntheticVoice'), aiGeneratedVisuals: val(form, 'disc.aiGeneratedVisuals'), sponsorship: val(form, 'disc.sponsorship').trim() || null };
  p.platforms = {
    youtube: { title: val(form, 'yt.title').trim(), description: val(form, 'yt.description'), tags: val(form, 'yt.tags'), containsSyntheticMedia: val(form, 'yt.containsSyntheticMedia') },
    instagram: { caption: val(form, 'ig.caption'), hashtags: val(form, 'ig.hashtags').split(/\s+/).filter(Boolean).map((h) => (h.startsWith('#') ? h : `#${h}`)), isAiGenerated: val(form, 'ig.isAiGenerated') },
  };
  p.generation = { ...p.generation, method: p.generation.method === 'sample' ? 'sample' : 'manual', at: new Date().toISOString() };
  return p;
}

export function openAssetUpload(item, refresh) {
  const close = modal('Add narration or media', html`
    <form id="upload" class="stack">
      ${field({ label: 'Kind', name: 'kind', type: 'select', value: 'screen_recording', options: [{ value: 'screen_recording', label: 'Screen recording (.mp4/.mov, ≤ 250 MB)' }, { value: 'screenshot', label: 'Screenshot (.png/.jpg)' }, { value: 'audio_narration', label: 'Your narration (.wav/.mp3/.m4a) — replaces the synthetic voice for this item' }, { value: 'music', label: 'Music (licensed)' }, { value: 'generated_image', label: 'AI-generated image (labelled on screen)' }] })}
      ${field({ label: 'Usage rights', name: 'usage_rights', type: 'select', value: 'owned', options: [{ value: 'owned', label: 'I created it / own it' }, { value: 'licensed', label: 'Licensed (enter the licence)' }, { value: 'cc', label: 'Creative Commons (enter the licence)' }, { value: 'ofl', label: 'Open font/asset licence' }] })}
      ${field({ label: 'Licence / terms (required for licensed or CC)', name: 'license' })}
      ${field({ label: 'Attribution (if the licence requires it)', name: 'attribution' })}
      ${field({ label: 'Music: licensed for which platforms? (comma separated: youtube, instagram)', name: 'platforms', value: 'youtube' })}
      ${field({ label: 'Narration: this is my own voice, or I have the speaker\'s consent', name: 'voice_consent', type: 'checkbox' })}
      ${field({ label: 'Screen media: I watched it and it shows no names, emails, tokens, tabs, notifications or other private information', name: 'privacy', type: 'checkbox' })}
      <label class="field"><span>File</span><input type="file" name="file" required></label>
      ${canRecordScreen() ? html`<div class="row"><button class="btn" data-record-screen type="button">Record laptop screen</button><span class="small muted">Captures this PC's screen with cursor tracking for tutorial zoom.</span></div>` : ''}
      <button class="btn primary" type="submit">Upload</button>
    </form>`.toString(), {
    onMount: (root) => {
      root.querySelector('[data-record-screen]')?.addEventListener('click', () => {
        openScreenRecorder({ contentId: item.id, onUploaded: () => { close(); refresh(); } });
      });
      const form = root.querySelector('#upload');
      form.onsubmit = (e) => {
        e.preventDefault();
        act(form.querySelector('[type=submit]'), async () => {
          const file = form.querySelector('[name=file]').files[0];
          if (!file) throw new Error('Choose a file');
          const kind = form.querySelector('[name=kind]').value;
          const q = new URLSearchParams({ kind, usage_rights: form.querySelector('[name=usage_rights]').value, license: form.querySelector('[name=license]').value, attribution: form.querySelector('[name=attribution]').value, platforms: form.querySelector('[name=platforms]').value.replace(/\s/g, ''), voice_consent: form.querySelector('[name=voice_consent]').checked ? '1' : '0', content_id: item.id, filename: file.name });
          const asset = await api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
          if (['screen_recording', 'screenshot'].includes(kind) && form.querySelector('[name=privacy]').checked) await api('POST', `/api/assets/${asset.id}/privacy-checked`);
          close();
          toast(kind === 'audio_narration' ? 'Narration uploaded. Use Regenerate → Render to rebuild the video with your voice.' : `Uploaded ${esc(file.name)}. Use Edit → "Insert a real media scene".`);
          await refresh();
        });
      };
    },
  });
}
