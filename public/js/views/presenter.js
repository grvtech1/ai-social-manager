// Studio → Layout & media, and Record voice (in the browser, with the script on screen).
import { api, apiUpload, act, html, modal, mount, field, toast, badge } from '../lib.js';
import { openVeoClip } from './veo.js';
import { openPagePicker } from './page-broll.js';
import { openMotionPicker } from './motion-card.js';
import { checkTake, recordSample, verdictHtml, SAMPLE_SECONDS } from './take-check.js';
import { prompterLines, styleLabel } from './teleprompter.js';
import { openTranscriptEditor } from './studio-transcript.js';

const MODES = [
  ['none', 'Full-screen visuals', 'No presenter — the animated slides fill the screen.'],
  ['photo', 'My photo', 'Your photo on top with gentle motion and a live voice waveform. Not AI; use your recorded voice.'],
  ['camera', 'My camera clip', 'You on camera reading the script. The clip\'s audio becomes the narration. Not AI.'],
  ['avatar', 'AI avatar clip', 'A lip-synced clip made from your photo by an avatar service. Labelled as AI on screen and on both platforms.'],
];

async function upload(file, kind, contentId, consent, extra = {}, onProgress = null) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const q = new URLSearchParams({ kind, usage_rights: 'owned', voice_consent: consent ? '1' : '0', filename: file.name || `recording.${ext || 'webm'}`, ...(contentId ? { content_id: contentId } : {}), ...extra });
  const headers = { 'Content-Type': file.type || 'application/octet-stream' };
  // A phone recording can be hundreds of MB over Wi-Fi: show how far the upload is.
  if (onProgress) return apiUpload(`/api/assets?${q}`, file, { headers, onProgress });
  return api('POST', `/api/assets?${q}`, file, { raw: true, headers });
}

function faceMarker(root) {
  const img = root.querySelector('[data-face-img]');
  const line = root.querySelector('[data-face-line]');
  const slider = root.querySelector('[name=focusY]');
  if (!img || !line || !slider) return;
  const place = () => { line.style.top = `${Number(slider.value) * 100}%`; };
  slider.addEventListener('input', place);
  place();
}

/**
 * Mark your face centre on your own clip: the chosen file (or the clip already attached) is
 * decoded in the browser, a frame about 1 s in is drawn, and the slider moves a line over it.
 * Returns a getter for the value (0 = top of the picture, 1 = bottom).
 */
function clipFacePicker(root, existingUrl) {
  const input = root.querySelector('[name=clipFile]');
  const pick = root.querySelector('[data-clip-pick]');
  const canvas = root.querySelector('[data-clip-frame]');
  const line = root.querySelector('[data-clip-line]');
  const note = root.querySelector('[data-clip-note]');
  const slider = root.querySelector('[name=clipFocusY]');
  const value = () => Math.min(1, Math.max(0, Number(slider?.value ?? 0.5)));
  if (!input || !slider) return value;
  const place = () => { line.style.top = `${value() * 100}%`; };
  slider.addEventListener('input', place);
  let objectUrl = null;
  const showFrame = (src) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'metadata';
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); };
    v.onseeked = () => {
      canvas.height = 300;
      canvas.width = Math.round((300 * v.videoWidth) / v.videoHeight);
      canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
      pick.hidden = false;
      note.textContent = v.videoWidth > v.videoHeight ? 'Landscape clip: the video uses the middle part of the picture.' : '';
      place();
      v.removeAttribute('src');
      v.load();
    };
    v.onerror = () => {
      pick.hidden = true;
      note.textContent = 'This browser cannot show a frame of this file (the app can still use it). Set the slider by eye: 0.5 = the middle of the picture.';
    };
    v.src = src;
  };
  input.addEventListener('change', () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    const f = input.files[0];
    objectUrl = f ? URL.createObjectURL(f) : null;
    if (objectUrl) showFrame(objectUrl);
  });
  if (existingUrl) showFrame(existingUrl);
  return value;
}

export async function openPresenter(item, refresh) {
  // The cold-open section is extra: if its request fails, the dialog still opens without it.
  const [d, co] = await Promise.all([
    api('GET', `/api/content/${item.id}/presenter`),
    api('GET', `/api/content/${item.id}/cold-open`).catch(() => null),
  ]);
  const mode = d.presenter.mode;
  const photo = d.files.photo.find((f) => f.id === (d.presenter.assetId ?? d.defaults.photoAssetId)) ?? d.files.photo[0] ?? null;
  const clipList = mode === 'avatar' ? d.files.avatar : d.files.camera;
  const close = modal('Layout & media', html`
    <p class="small">Split screen: presenter on top, clip below, captions on the line between them. Every change makes a new version that is re-rendered and reviewed again.</p>
    ${d.waitingFor ? html`<div class="alert warn"><span>Waiting for ${d.waitingFor} — upload it below and the video renders automatically.</span></div>` : ''}
    <h3>Presenter</h3>
    <div class="grid g2">${MODES.map(([k, label, help]) => html`<label class="check field idea-card"><input type="radio" name="mode" value="${k}" ${k === mode ? 'checked' : ''}><span><strong>${label}</strong><div class="help">${help}</div></span></label>`)}</div>
    <div class="card" data-for="photo">
      ${photo ? html`<div class="face-pick"><img data-face-img src="${photo.url}" alt="Presenter photo"><span class="face-line" data-face-line></span></div>` : html`<p class="small muted">No photo yet.</p>`}
      ${field({ label: 'Where is your face centre? (drag to the middle of your face)', name: 'focusY', type: 'range', value: d.presenter.focusY ?? d.defaults.focusY, attrs: 'min="0" max="1" step="0.01"' })}
      <label class="field"><span>Use a different photo (front-facing, good light, shoulders visible)</span><input type="file" name="photoFile" accept=".png,.jpg,.jpeg"></label>
      <label class="check field small"><input type="checkbox" name="photoConsent"><span>This photo is of me (or the person shown has given written consent).</span></label>
      ${d.ownNarration ? html`<div class="alert good"><span>Your recorded narration is attached.</span></div>` : html`<div class="alert info"><span>Record your voice for this video (Studio → Record voice) — otherwise the synthetic voice is used and disclosed.</span></div>`}
    </div>
    <div class="card" data-for="camera avatar">
      <p class="small"><strong>Camera:</strong> phone upright, eye level, face lit from the front, read the script (Record voice shows it large). Leave space above your head: in the face-first layout the top third holds the cards, so your eyes should sit a little below the middle of the screen (set "Where is your face centre?" to match). <strong>AI avatar test:</strong> 1) Record voice here. 2) In an avatar service's free trial (e.g. HeyGen, D-ID, Hedra), make a talking photo from your photo + that audio file. 3) Download the MP4 and upload it below.</p>
      ${clipList.length ? html`<p class="small">Your clips: ${clipList.map((c) => html`<a href="${c.url}" target="_blank" rel="noopener">${c.original_name}</a> <button class="btn sm" data-fix-transcript="${c.id}" type="button" title="Edit word-level transcript">Fix transcript</button> `)}</p>` : ''}
      <div class="row"><label class="btn sm">Check a test take… <input type="file" data-take-file accept=".mp4,.mov,.webm" hidden></label><span class="small muted">Recording on the phone? First record about 5 seconds where you will sit, saying a line. Lens, light and sound are checked in seconds; nothing is saved.</span></div>
      <div data-take-result></div>
      <label class="field"><span>Upload the clip (.mp4/.mov/.webm)</span><input type="file" name="clipFile" accept=".mp4,.mov,.webm"></label>
      <div class="face-pick" data-clip-pick hidden><canvas data-clip-frame></canvas><span class="face-line" data-clip-line></span></div>
      <p class="small muted" data-clip-note></p>
      ${field({ label: 'Where is your face centre in the clip? (drag the line to the middle of your face)', name: 'clipFocusY', type: 'range', value: d.presenter.focusY ?? d.defaults.focusY, attrs: 'min="0" max="1" step="0.01"' })}
      <div data-for="camera">${field({ label: 'Background', name: 'background', type: 'select', value: d.presenter.background ?? d.defaults.background, options: [{ value: 'original', label: 'As recorded' }, { value: 'studio', label: 'Studio: you are cut out on this PC and placed in a designed studio (video and voice stay real)' }] })}</div>
      <div data-for="camera">${field({ label: 'Studio colour profile', name: 'studioGrade', type: 'select', value: d.presenter.studioGrade ?? 'neutral', options: [{ value: 'neutral', label: 'Neutral — keep the recorded look (recommended)' }, { value: 'crisp', label: 'Gentle contrast and detail' }, { value: 'warm', label: 'Brighter and warmer — for dim clips only' }, { value: 'clear', label: 'Clear and match — removes haze, then matches your contrast, colour and light to the studio (best for phone clips)' }] })}<p class="help">Applies with the studio background. Preview skin tones and hair edges before approval. Clear and match measures the clip: haze is removed only if there is any, and your tones are moved to the studio's light within limits. Soft focus and glare need a better recording.</p></div>
      <label class="check field small"><input type="checkbox" name="consent"><span>This is me (or the person shown has given written consent).</span></label>
    </div>
    <button class="btn primary" data-save-presenter type="button">Save presenter</button>
    ${co ? html`<h3>Cold open</h3>
    <p class="small muted">The first 1–3 seconds of a face-first video: a real clip from a later point plays in the clip half while you say the hook line, so the viewer sees the result before they can swipe. Your screen recording first (the last seconds its point shows, where the result is), else a stock clip; never an AI clip.</p>
    ${co.options.length || co.coValue !== 'auto' ? html`<div class="co-select-row">
      <select data-co-select>
        <option value="auto" ${co.coValue === 'auto' ? 'selected' : ''}>Auto${co.suggestion ? ` (point ${d.scenes.findIndex((s) => s.id === co.suggestion.sceneId) + 1})` : ' (no clip yet)'}</option>
        ${co.options.map((opt) => { const idx = d.scenes.findIndex((s) => s.id === opt.sceneId); return html`<option value="${opt.sceneId}" ${co.coValue === opt.sceneId ? 'selected' : ''}>Point ${idx + 1}: ${opt.kind === 'recording' ? 'your screen recording' : 'stock clip'}${idx >= 0 ? ` — ${String(d.scenes[idx].onScreen ?? '').slice(0, 40)}` : ''}</option>`; })}
        <option value="off" ${co.coValue === 'off' ? 'selected' : ''}>Off</option>
      </select>
    </div>` : html`<p class="small muted">No later point has a stock clip or your screen recording yet. Add one below (Per point) and it can open the video.</p>`}` : ''}
    <h3>Per point: what plays besides you</h3>
    <p class="small muted">Face-first videos show a stock or AI clip full screen while you keep talking; split videos show it in the bottom half. AI clips (Google Veo) are always tagged "AI-generated" and labelled on both platforms. A real web page (a news report, the source itself) shows the lines you say highlighted as you say them.</p>
    ${d.stockKey ? html`<button class="btn" data-auto type="button">Auto-pick stock clips for hook &amp; context scenes</button>` : html`<p class="small muted">Free stock clips need a Pexels API key (pexels.com/api → Setup → Secrets).</p>`}
    <div class="table-wrap"><table><thead><tr><th>#</th><th>Scene</th><th>Plays</th><th></th></tr></thead><tbody>
    ${d.scenes.map((s, i) => html`<tr><td>${i + 1}</td><td class="small"><span class="badge">${s.role}</span> ${s.onScreen}<div class="help">${s.narration}</div></td>
      <td>${s.clip === 'media' ? html`<span class="small">its own media</span>` : html`<select data-clip="${s.id}">${[['visual', 'Animated visual'], ['stock', 'Stock clip'], ['recording', 'Screen recording'], ['page', 'Real web page'], ['motion', 'Motion card'], ['ai', 'AI clip (Veo)']].map(([v, l]) => html`<option value="${v}" ${v === s.clip ? 'selected' : ''}>${l}</option>`)}</select>
        ${s.clipAsset ? html`<div class="help"><a href="${s.clipAsset.url}" target="_blank" rel="noopener">${s.clipAsset.original_name}</a>${s.clipAsset.attribution ? ` — ${s.clipAsset.attribution}` : ''}${s.clip === 'ai' ? ' — AI-generated' : ''}${s.clip === 'page' ? ` — ${s.page?.marks?.length ?? 0} highlight(s)${s.layout === 'face' ? ', full screen' : ''}` : ''}</div>` : ''}`}</td>
      <td>${s.clip === 'media' ? '' : html`<button class="btn sm" data-page="${s.id}" type="button">Web page…</button> <button class="btn sm" data-motion="${s.id}" type="button">Motion…</button> <button class="btn sm" data-stock="${s.id}" data-q="${s.suggestedQuery}" type="button" ${d.stockKey ? '' : 'disabled'}>Find stock…</button>${s.role === 'demo' || (s.role === 'hook' && ['camera', 'avatar'].includes(mode)) ? '' : html` <button class="btn sm" data-veo="${s.id}" type="button">Veo…</button>`}`}</td></tr>`)}
    </tbody></table></div>`.toString(), {
    wide: true,
    onMount: (root) => {
      const show = () => {
        const m = root.querySelector('[name=mode]:checked')?.value ?? 'none';
        root.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(m); });
      };
      root.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', show));
      show();
      const takeFile = root.querySelector('[data-take-file]');
      takeFile.addEventListener('change', () => act(null, async () => {
        const f = takeFile.files[0];
        if (!f) return;
        const out = root.querySelector('[data-take-result]');
        mount(out, html`<p class="small muted">Checking ${f.name}…</p>`);
        try {
          mount(out, verdictHtml(await checkTake(f)));
        } catch (err) {
          mount(out, '');
          throw err;
        } finally {
          takeFile.value = '';
        }
      }));
      faceMarker(root);
      // "Fix transcript" button next to each camera / avatar clip in the clip list.
      root.querySelectorAll('[data-fix-transcript]').forEach((btn) => {
        btn.onclick = () => {
          const clipId = btn.dataset.fixTranscript;
          const asset = clipList.find((c) => c.id === clipId);
          if (asset) openTranscriptEditor(asset).catch((err) => toast(err.message, 'bad'));
        };
      });
      const clipFocus = clipFacePicker(root, clipList[0]?.url ?? null);
      root.querySelector('[data-save-presenter]').onclick = (e) => act(e.target, async () => {
        const m = root.querySelector('[name=mode]:checked').value;
        const clipMode = m === 'camera' || m === 'avatar';
        let assetId = null;
        if (m === 'photo') {
          const f = root.querySelector('[name=photoFile]').files[0];
          if (f && !root.querySelector('[name=photoConsent]').checked) throw new Error('Confirm that the photo is of you');
          assetId = f ? (await upload(f, 'presenter_photo', null, true)).id : photo?.id ?? null;
        }
        if (clipMode) {
          const f = root.querySelector('[name=clipFile]').files[0];
          if (f) {
            if (!root.querySelector('[name=consent]').checked) throw new Error('Confirm that this is you');
            // The face centre you marked on the clip's frame goes with it (one version, one render).
            const a = await upload(f, m === 'avatar' ? 'avatar_video' : 'presenter_video', item.id, true, { focus_y: String(clipFocus()), ...(m === 'camera' ? { background: root.querySelector('[name=background]').value, studio_grade: root.querySelector('[name=studioGrade]').value } : {}) });
            toast(a.notApplied ? a.notApplied : a.applied?.waitingFor ? `Saved — waiting for ${a.applied.waitingFor}` : 'Clip uploaded — rendering with it now');
            close();
            await refresh();
            return;
          }
          assetId = clipList[0]?.id ?? null;
        }
        const focusY = clipMode ? clipFocus() : Number(root.querySelector('[name=focusY]')?.value ?? d.defaults.focusY);
        const r = await api('POST', `/api/content/${item.id}/presenter`, { mode: m, assetId, focusY, ...(m === 'camera' ? { background: root.querySelector('[name=background]').value, studioGrade: root.querySelector('[name=studioGrade]').value } : {}) });
        toast(r.waitingFor ? `Saved v${r.versionNo} — waiting for ${r.waitingFor}` : `Saved v${r.versionNo} — rendering`);
        close();
        await refresh();
      });
      // Cold-open select: saves immediately when changed.
      const coSel = root.querySelector('[data-co-select]');
      coSel?.addEventListener('change', () => act(null, async () => {
        const val = coSel.value;
        const sceneId = val === 'off' ? null : val === 'auto' ? 'auto' : val;
        await api('PUT', `/api/content/${item.id}/cold-open`, { sceneId });
        close();
        await refresh();
      }));
      root.querySelectorAll('[data-clip]').forEach((sel) => {
        sel.onchange = () => {
          const kind = sel.value;
          const scene = d.scenes.find((s) => s.id === sel.dataset.clip);
          const reopen = () => { close(); return refresh(); };
          // Stock and AI clips are picked in their own window first; nothing is saved yet.
          if (kind === 'page') {
            sel.value = scene.clip;
            return openPagePicker(item, d, scene, reopen);
          }
          if (kind === 'motion') {
            sel.value = scene.clip;
            return openMotionPicker(item, d, scene, reopen);
          }
          if (kind === 'stock' || kind === 'ai') {
            sel.value = scene.clip;
            if (kind === 'stock') return openStockPicker(item, scene.id, scene.suggestedQuery, reopen);
            if (scene.role === 'demo') return toast('A demo point must show the real thing — use a screen recording', 'bad');
            return openVeoClip(item, d, scene, reopen);
          }
          return act(sel, async () => {
            let assetId = null;
            if (kind === 'recording') {
              assetId = d.files.recordings[0]?.id;
              if (!assetId) throw new Error('Upload a screen recording first (Add narration / media)');
            }
            await api('POST', `/api/content/${item.id}/clips`, { sceneId: scene.id, kind, assetId });
            await reopen();
          }, 'Saved — rendering');
        };
      });
      root.querySelectorAll('[data-stock]').forEach((b) => {
        b.onclick = () => openStockPicker(item, b.dataset.stock, b.dataset.q, () => { close(); return refresh(); });
      });
      root.querySelectorAll('[data-page]').forEach((b) => {
        b.onclick = () => openPagePicker(item, d, d.scenes.find((s) => s.id === b.dataset.page), () => { close(); return refresh(); });
      });
      root.querySelectorAll('[data-motion]').forEach((b) => {
        b.onclick = () => openMotionPicker(item, d, d.scenes.find((s) => s.id === b.dataset.motion), () => { close(); return refresh(); });
      });
      root.querySelectorAll('[data-veo]').forEach((b) => {
        b.onclick = () => openVeoClip(item, d, d.scenes.find((s) => s.id === b.dataset.veo), () => { close(); return refresh(); });
      });
      root.querySelector('[data-auto]')?.addEventListener('click', (e) => act(e.target, async () => {
        await api('POST', `/api/content/${item.id}/clips/auto`);
        close();
        await refresh();
      }, 'Picking stock clips in the background — it re-renders when done'));
    },
  });
}

function openStockPicker(item, sceneId, query, done) {
  const close = modal('Find a stock clip (Pexels)', html`
    <p class="small">Free for commercial use. Credits are added to the descriptions automatically. Pick footage that illustrates the idea — never something that pretends to be a real demo.</p>
    <div class="row">${field({ label: 'Search', name: 'q', value: query })}<button class="btn" data-search type="button">Search</button></div>
    <div id="stock-results" class="stock-grid"></div>`.toString(), {
    wide: true,
    onMount: (root) => {
      const box = root.querySelector('#stock-results');
      const search = () => act(root.querySelector('[data-search]'), async () => {
        const results = await api('GET', `/api/stock/search?q=${encodeURIComponent(root.querySelector('[name=q]').value)}`);
        mount(box, results.length ? html`${results.map((r) => html`<button class="stock-tile" data-pick="${r.id}" type="button"><img src="${r.image}" alt="" loading="lazy"><span class="small">${r.duration}s · ${r.author}</span></button>`)}` : html`<p class="muted small">No clips found — try simpler words (e.g. "student laptop").</p>`);
        box.querySelectorAll('[data-pick]').forEach((b) => {
          b.onclick = () => act(b, async () => {
            b.textContent = 'Downloading…';
            await api('POST', `/api/content/${item.id}/clips/stock`, { sceneId, videoId: b.dataset.pick });
            close();
            await done();
          }, 'Clip added — rendering');
        });
      });
      root.querySelector('[data-search]').onclick = search;
      if (query) search();
    },
  });
}

/** What to say per scene when speaking in your own words: the point, and any sourced fact. */
function talkingPoints(pkg) {
  const claims = Object.fromEntries(pkg.claims.map((c) => [c.id, c]));
  // How each line is said (stress and pauses from its delivery cue), as in the teleprompter.
  const cued = prompterLines(pkg);
  return pkg.scenes.map((s, i) => {
    const v = s.visual;
    const point = [v.headline, v.heading, v.value && v.label ? `${v.value} ${v.label}` : v.label, v.text].filter(Boolean)[0] ?? '';
    const bullets = [...(v.items ?? []), ...(v.steps ?? []), ...(v.lines ?? [])];
    const facts = s.claimIds.map((id) => claims[id]).filter((c) => c && c.type !== 'advice' && c.sourceIds.length).map((c) => c.text);
    const said = cued.filter((l) => l.point === i);
    return { role: s.role, point, bullets, facts, line: s.narration, said, style: styleLabel(said[0]?.style ?? null) };
  });
}

// A line as it should be said: stressed words marked, ⏸ for a short pause and ⏸⏸ for a long one.
const saidHtml = (p) => (p.said.some((l) => l.tokens)
  ? html`${p.said.map((l) => (l.tokens ? html`${l.tokens.map((t) => (t.pause ? html`<span class="pz ${t.pause}">${t.pause === 'long' ? '⏸⏸' : '⏸'}</span> ` : t.stress ? html`<span class="st">${t.word}</span> ` : html`${t.word} `))}` : html`${l.text} `))}`
  : p.line);

// Camera framing guide, as shares of the 9:16 frame. Keep in step with faceFrame() and
// FACE_FULL_AT in src/media/slides.js: the cards sit in the band, your face centre at 56 %
// (eyes a little above it), so the preview looks like the finished face-first video.
const GUIDE = { cardTop: 13.5, cardHeight: 30.7, cardSide: 5, eyes: 52, faceCentre: 0.56 };
const VIDEO_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const COUNTDOWN = 3;
const pickType = (types) => types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
// Remembered device choices are a convenience only; a private window simply starts fresh.
const recall = (k) => {
  try {
    return localStorage.getItem(k) || '';
  } catch {
    return '';
  }
};
const remember = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // storage blocked: nothing to remember
  }
};

/**
 * Record your voice — or your camera and voice — in the browser, with the script on screen.
 * Talking points (recommended): one point at a time, say it your way, press Space / "Next point"
 * when you move on — that marks the scene change exactly (the next card appears right there).
 * Full script: read it word for word (the app matches your words to the script).
 * Camera: any camera Windows offers (a phone linked as a connected camera, DroidCam, a webcam);
 * the clip becomes the face-first video, with your face where the preview guide shows it.
 */
export function openRecorder(item, pkg, refresh) {
  const points = talkingPoints(pkg);
  const english = (pkg.language ?? 'en') === 'en';
  let rec = null;
  let stream = null;
  let chunks = [];
  let blob = null;
  let markers = [];
  let started = 0;
  let current = 0;
  let mode = 'points';
  let source = pkg.presenter?.mode === 'camera' || recall('asm.rec.source') === 'camera' ? 'camera' : 'voice';
  let recordedSource = source;
  let closed = false;
  let previewUrl = null;
  let onKey = null;
  let countdown = null;
  let takeController = null;
  // The screen stays on while recording (a phone would dim and lock mid-take).
  let wakeLock = null;
  const holdScreen = async () => {
    try {
      const lock = await navigator.wakeLock?.request('screen');
      // Stopped (or closed) while the browser was still granting it: let it go at once.
      if (closed || rec?.state !== 'recording') lock?.release().catch(() => {});
      else wakeLock = lock ?? null;
    } catch {
      wakeLock = null; // not allowed here (battery saver): recording still works
    }
  };
  const releaseScreen = () => {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
  };
  const stopMic = () => {
    releaseScreen();
    takeController?.abort();
    clearInterval(countdown);
    countdown = null;
    if (rec?.state === 'recording') rec.stop();
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  };
  const dropPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  };
  const close = modal('Record your voice or camera', html`
    <div class="row">
      <label class="check small"><input type="radio" name="source" value="voice"><span><strong>Voice only</strong></span></label>
      <label class="check small"><input type="radio" name="source" value="camera"><span><strong>Camera + voice</strong> — your face on screen (face-first video)</span></label>
    </div>
    <div class="row" data-devices hidden>
      <label class="field small"><span>Camera</span><select name="camera"></select></label>
      <label class="field small"><span>Microphone</span><select name="mic"></select></label>
    </div>
    <div class="row">
      <label class="check small"><input type="radio" name="recmode" value="points" checked><span><strong>Talking points</strong> — say it your way (sounds most natural)</span></label>
      <label class="check small"><input type="radio" name="recmode" value="script"><span><strong>Full script</strong> — read it word for word</span></label>
    </div>
    <p class="small muted" data-tip></p>
    <div class="rec-stage">
      <div class="cam-frame" data-cam hidden>
        <video data-live muted playsinline autoplay></video>
        <div class="cam-cards" data-guide-cards><span>cards</span></div>
        <div class="cam-eyes" data-guide-eyes><span>eyes</span></div>
        <div class="cam-count" data-count hidden></div>
      </div>
      <div class="teleprompter" data-prompt></div>
    </div>
    <p class="small muted" data-camstatus hidden></p>
    <div class="row" data-takecheck-row hidden><button class="btn sm" data-takecheck type="button">Check light &amp; sound (5 s)</button><span class="small muted">Before the real take: sit where you will record and say a line.</span></div>
    <div data-takeresult></div>
    <div class="row"><button class="btn primary" data-rec type="button">● Start recording</button><button class="btn" data-next type="button" hidden>Next point ▶ (Space)</button><span class="small muted" data-status></span></div>
    <audio data-preview controls hidden></audio>
    <video class="cam-playback" data-playback controls playsinline hidden></video>
    <label class="check field small"><input type="checkbox" name="consent"><span data-consent-text>This is my own voice.</span></label>
    <button class="btn primary" data-use type="button" disabled>Use this recording</button>`.toString(), {
    wide: true,
    // A stray Esc must not end a take: closing is the ✕ only.
    escape: false,
    onClose: () => {
      closed = true;
      stopMic();
      dropPreview();
      if (onKey) document.removeEventListener('keydown', onKey);
    },
    onMount: (root) => {
      const prompt = root.querySelector('[data-prompt]');
      const tip = root.querySelector('[data-tip]');
      const btn = root.querySelector('[data-rec]');
      const next = root.querySelector('[data-next]');
      const status = root.querySelector('[data-status]');
      const preview = root.querySelector('[data-preview]');
      const playback = root.querySelector('[data-playback]');
      const use = root.querySelector('[data-use]');
      const camBox = root.querySelector('[data-cam]');
      const live = root.querySelector('[data-live]');
      const count = root.querySelector('[data-count]');
      const devices = root.querySelector('[data-devices]');
      const camStatus = root.querySelector('[data-camstatus]');
      const camSelect = root.querySelector('[name=camera]');
      const micSelect = root.querySelector('[name=mic]');
      const consentText = root.querySelector('[data-consent-text]');
      const takeRow = root.querySelector('[data-takecheck-row]');
      const takeBtn = root.querySelector('[data-takecheck]');
      const takeResult = root.querySelector('[data-takeresult]');
      let timer = null;
      let previewAttempt = 0;
      // Guide positions are set here (the page's CSP blocks inline style attributes).
      Object.assign(root.querySelector('[data-guide-cards]').style, { top: `${GUIDE.cardTop}%`, height: `${GUIDE.cardHeight}%`, left: `${GUIDE.cardSide}%`, right: `${GUIDE.cardSide}%` });
      root.querySelector('[data-guide-eyes]').style.top = `${GUIDE.eyes}%`;
      const setInputsDisabled = (off) => root.querySelectorAll('[name=recmode], [name=source], [name=camera], [name=mic]').forEach((r) => { r.disabled = off; });

      // ---- camera: live preview, device choice, framing guide ----
      const fillDevices = async () => {
        const list = await navigator.mediaDevices.enumerateDevices();
        const options = (kind, sel, chosen) => {
          const found = list.filter((d) => d.kind === kind);
          mount(sel, html`${found.map((d, i) => html`<option value="${d.deviceId}">${d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${i + 1}`}</option>`)}`);
          if (chosen && found.some((d) => d.deviceId === chosen)) sel.value = chosen;
        };
        const settings = (kindTrack) => stream?.getTracks().find((t) => t.kind === kindTrack)?.getSettings() ?? {};
        options('videoinput', camSelect, settings('video').deviceId);
        options('audioinput', micSelect, settings('audio').deviceId);
      };
      const describeCamera = () => {
        const s = stream?.getVideoTracks()[0]?.getSettings() ?? {};
        if (!s.width) return;
        const portrait = s.height > s.width;
        camStatus.hidden = false;
        camStatus.textContent = `Camera picture: ${s.width}×${s.height}${s.frameRate ? ` at ${Math.round(s.frameRate)} fps` : ''}. `
          + (portrait ? 'Portrait: the whole picture is used.' : 'Landscape: the video uses the middle part, as in the preview.')
          + (Math.max(s.width, s.height) < 1280 ? ' Low resolution: choose your phone camera (or a higher quality setting) for a sharp video.' : '');
      };
      const startPreview = async () => {
        const attempt = ++previewAttempt;
        mount(takeResult, '');
        stream?.getTracks().forEach((t) => t.stop());
        stream = null;
        // The camera you picked is used exactly; a remembered one is only preferred (it may be unplugged).
        const device = (sel, key) => (sel.value ? { deviceId: { exact: sel.value } } : recall(key) ? { deviceId: { ideal: recall(key) } } : {});
        // Nothing chosen yet: on a phone prefer the front (selfie) camera, so you see the script and yourself.
        const facing = camSelect.value || recall('asm.rec.camera') ? {} : { facingMode: { ideal: 'user' } };
        try {
          const fresh = await navigator.mediaDevices.getUserMedia({
            video: { ...device(camSelect, 'asm.rec.camera'), ...facing, width: { ideal: 1920 }, height: { ideal: 1920 }, frameRate: { ideal: 30 } },
            audio: { ...device(micSelect, 'asm.rec.mic'), echoCancellation: true, noiseSuppression: true },
          });
          // Closed (or switched to voice) while the browser was still asking: release at once.
          if (closed || source !== 'camera' || attempt !== previewAttempt) {
            fresh.getTracks().forEach((t) => t.stop());
            return;
          }
          stream = fresh;
          live.srcObject = stream;
          await fillDevices();
          describeCamera();
        } catch (err) {
          if (closed || source !== 'camera' || attempt !== previewAttempt) return;
          camStatus.hidden = false;
          camStatus.textContent = `Camera not available: ${err.message}. Check that the phone is linked (Windows Settings → Bluetooth & devices → Mobile devices) and no other app is using the camera.`;
        }
      };
      const showSource = () => {
        mount(takeResult, '');
        const cam = source === 'camera';
        camBox.hidden = !cam;
        devices.hidden = !cam;
        camStatus.hidden = !cam;
        takeRow.hidden = !cam;
        consentText.textContent = cam ? 'This is me: my own face and voice.' : 'This is my own voice.';
        if (cam) startPreview();
        else {
          stream?.getTracks().forEach((t) => t.stop());
          stream = null;
        }
        draw();
      };
      root.querySelectorAll('[name=source]').forEach((r) => {
        r.checked = r.value === source;
        r.addEventListener('change', () => {
          if (rec?.state === 'recording' || takeController) return;
          source = root.querySelector('[name=source]:checked').value;
          remember('asm.rec.source', source);
          showSource();
        });
      });
      for (const [sel, key] of [[camSelect, 'asm.rec.camera'], [micSelect, 'asm.rec.mic']]) {
        sel.addEventListener('change', () => {
          if (takeController) return;
          remember(key, sel.value);
          startPreview();
        });
      }
      const drawPrompt = () => {
        if (mode === 'script') {
          tip.textContent = english
            ? 'Quiet room, mic 10–15 cm away, natural pace. Small slips are fine — captions follow what you actually say.'
            : 'Quiet room, mic 10–15 cm away, natural pace. Captions show these lines, so keep your words close to them.';
          mount(prompt, html`${points.map((p, i) => html`<p><span class="badge">${i + 1}</span> ${saidHtml(p)}</p>`)}`);
          return;
        }
        const p = points[current];
        if (!english) {
          // Hinglish/Hindi: captions show the script lines (speech isn't transcribed in Roman
          // letters), so the line itself is the prompt — said naturally, one line at a time.
          tip.textContent = 'Say this line to the camera/mic in your natural voice, then press Space (or Next point) for the next one. Small changes are fine; captions show these lines.';
          mount(prompt, html`<p class="small muted">Point ${current + 1} of ${points.length} · ${p.role}${p.point ? ` · on screen: ${p.point}` : ''}</p>
            ${p.style ? html`<p class="tp-style">${p.style}</p>` : ''}
            <p class="tp-point">${saidHtml(p)}</p>
            ${p.facts.map((f) => html`<p class="small"><span class="badge warn">say exactly</span> ${f}</p>`)}`);
          return;
        }
        tip.textContent = 'Look at the point, then say it to the camera/mic the way you would explain it to a friend. Press Space (or Next point) as you move to the next one. Numbers marked "say exactly" come from a source.';
        mount(prompt, html`<p class="small muted">Point ${current + 1} of ${points.length} · ${p.role}</p>
          <p class="tp-point">${p.point || p.line}</p>
          ${p.bullets.length ? html`<ul>${p.bullets.map((b) => html`<li>${b}</li>`)}</ul>` : ''}
          ${p.facts.map((f) => html`<p class="small"><span class="badge warn">say exactly</span> ${f}</p>`)}
          <details><summary class="small">Script line (for reference)</summary><p class="small">${saidHtml(p)}</p></details>`);
      };
      const draw = () => {
        drawPrompt();
        if (source === 'camera' && rec?.state !== 'recording') {
          tip.textContent = 'Phone upright at eye level, light on your face. Keep your head below the dotted box (the cards appear there) and your eyes on the yellow line. Recording starts after a 3-second countdown; then press Space as you move to each next point.';
        }
      };
      const advance = () => {
        if (rec?.state !== 'recording' || mode !== 'points') return;
        if (current < points.length - 1) {
          markers = [...markers, Math.round((performance.now() - started) / 10) / 100];
          current += 1;
          draw();
          next.textContent = current === points.length - 1 ? 'Finish ■' : 'Next point ▶ (Space)';
        } else rec.stop();
      };
      onKey = (e) => {
        if (e.code === 'Space' && rec?.state === 'recording') {
          e.preventDefault();
          if (!e.repeat) advance();
        }
      };
      document.addEventListener('keydown', onKey);
      root.querySelectorAll('[name=recmode]').forEach((r) => r.addEventListener('change', () => {
        if (rec?.state === 'recording') return;
        mode = root.querySelector('[name=recmode]:checked').value;
        current = 0;
        draw();
      }));
      showSource();
      // A short test take from the live camera, checked on the server before the real take.
      takeBtn.onclick = () => act(takeBtn, async () => {
        takeBtn.blur();
        if (closed || rec?.state === 'recording' || countdown || takeController) return;
        takeController = new AbortController();
        const controller = takeController;
        setInputsDisabled(true);
        btn.disabled = true;
        try {
          if (!stream) await startPreview();
          if (closed || controller.signal.aborted) return;
          if (!stream) throw new Error('The camera is not available');
          const checkedStream = stream;
          mount(takeResult, html`<p class="small muted">Recording a ${SAMPLE_SECONDS}-second test: say a line now, the way you will in the video…</p>`);
          const sample = await recordSample(checkedStream, SAMPLE_SECONDS, { signal: controller.signal });
          if (closed || controller.signal.aborted || stream !== checkedStream) return;
          mount(takeResult, html`<p class="small muted">Checking…</p>`);
          const verdict = await checkTake(sample, { name: 'take.webm', fromRecorder: true });
          if (!closed && !controller.signal.aborted && stream === checkedStream) mount(takeResult, verdictHtml(verdict));
        } catch (err) {
          if (closed || controller.signal.aborted) return;
          mount(takeResult, '');
          throw err;
        } finally {
          takeController = null;
          if (!closed) { setInputsDisabled(false); btn.disabled = false; }
        }
      });
      // Blur after a click, so a later Space press cannot also "click" a focused button.
      next.onclick = () => {
        advance();
        next.blur();
      };
      const finished = () => {
        releaseScreen();
        clearInterval(timer);
        stream?.getTracks().forEach((t) => t.stop());
        stream = null;
        const cam = recordedSource === 'camera';
        blob = new Blob(chunks, { type: cam ? 'video/webm' : 'audio/webm' });
        if (closed) return;
        previewUrl = URL.createObjectURL(blob);
        (cam ? playback : preview).src = previewUrl;
        (cam ? playback : preview).hidden = false;
        camBox.hidden = true;
        use.disabled = false;
        next.hidden = true;
        setInputsDisabled(false);
        btn.textContent = '● Record again';
        const marked = mode !== 'points' ? '' : markers.length === points.length - 1 ? ' · all points marked' : ` · stopped at point ${markers.length + 1} of ${points.length} (scenes will be timed from your words)`;
        status.textContent = `Recorded ${((performance.now() - started) / 1000).toFixed(0)} s${marked} — ${cam ? 'watch' : 'listen'}, then use it.`;
      };
      const beginRecording = () => {
        if (closed || !stream) return;
        recordedSource = source;
        const cam = source === 'camera';
        rec = new MediaRecorder(stream, cam
          ? { mimeType: pickType(VIDEO_TYPES), videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 128_000 }
          : { mimeType: pickType(['audio/webm;codecs=opus']) });
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        rec.onstop = finished;
        rec.start(1000);
        holdScreen();
        started = performance.now();
        btn.disabled = false;
        btn.textContent = '■ Stop';
        next.hidden = mode !== 'points';
        next.textContent = points.length > 1 ? 'Next point ▶ (Space)' : 'Finish ■';
        draw();
        timer = setInterval(() => { status.textContent = `Recording… ${((performance.now() - started) / 1000).toFixed(0)} s`; }, 500);
      };
      btn.onclick = async () => {
        btn.blur();
        if (countdown || takeController) return;
        if (rec?.state === 'recording') {
          rec.stop();
          return;
        }
        try {
          const cam = source === 'camera';
          if (cam && !stream) await startPreview();
          else if (!cam) stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
          if (!stream) return; // camera failed: the message is already on screen
          // Closed while the browser was still asking for the microphone: release it at once.
          if (closed) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          dropPreview();
          blob = null;
          use.disabled = true;
          preview.hidden = true;
          playback.hidden = true;
          camBox.hidden = !cam;
          chunks = [];
          markers = [];
          current = 0;
          setInputsDisabled(true);
          draw();
          if (!cam) {
            beginRecording();
            return;
          }
          // A short countdown, so you can look at the camera before the first word.
          let left = COUNTDOWN;
          btn.disabled = true;
          count.hidden = false;
          count.textContent = String(left);
          countdown = setInterval(() => {
            left -= 1;
            if (left > 0) {
              count.textContent = String(left);
              return;
            }
            clearInterval(countdown);
            countdown = null;
            count.hidden = true;
            beginRecording();
          }, 1000);
        } catch (err) {
          setInputsDisabled(false);
          toast(`${source === 'camera' ? 'Camera or microphone' : 'Microphone'} not available: ${err.message}`, 'bad');
        }
      };
      use.onclick = () => act(use, async () => {
        const cam = recordedSource === 'camera';
        if (!root.querySelector('[name=consent]').checked) throw new Error(cam ? 'Confirm that this is you (your face and voice)' : 'Confirm that this is your own voice');
        // Markers only when every point was marked (otherwise the app matches your words instead).
        const extra = mode === 'points' && markers.length === points.length - 1 ? { markers: markers.join(',') } : {};
        const a = cam
          ? await upload(new File([blob], `camera-${item.id}.webm`, { type: 'video/webm' }), 'presenter_video', item.id, true, { ...extra, focus_y: String(GUIDE.faceCentre), via: 'recorder' },
            (f) => { status.textContent = f < 1 ? `Uploading… ${Math.round(f * 100)} % — keep this page open` : 'Uploaded — saving…'; })
          : await upload(new File([blob], `narration-${item.id}.webm`, { type: 'audio/webm' }), 'audio_narration', item.id, true, extra);
        close();
        toast(a.notApplied ? a.notApplied : a.applied?.waitingFor ? `Saved — waiting for ${a.applied.waitingFor}`
          : a.applied?.aiEdit ? 'Your recording is in — AI Edit is cutting it line by line (Kaggle, about 15–20 min), then it renders. Studio → AI Edit shows each step.'
            : cam ? 'Your camera clip is in — rendering the face-first video now' : 'Your voice is in — rendering now (jump cuts + captions of what you said)');
        await refresh();
      });
    },
  });
}

export { badge };
