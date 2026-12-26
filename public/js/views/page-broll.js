// A real web page as a point's clip (page B-roll): capture one of the script's sources (or any
// public web address) once, then choose the lines to highlight by clicking their first and last
// word on the captured page — no typing, so a line is always really on the page. Stamps
// ("Spam folder"), where it plays (half or full screen), what is hidden (photos of people, emails,
// phone numbers, form fields the live page filled in), a privacy look, and a preview of three
// frames before it is saved. Optionally a re-creation of what a source says was done on the page:
// text typed into one of its form fields and a button pressed (the clip is tagged "Re-creation";
// the live page itself is never filled in). The video renders with it straight away.
import { api, act, html, modal, mount, toast } from '../lib.js';

const MAX_MARKS = 4;
const MAX_STAMPS = 2;
const STAMP_KINDS = [['ok', '✓ green'], ['no', '✕ red'], ['warn', '! orange']];

// The same word comparison as the server (src/media/page-text.js): quotes, dashes, case and
// punctuation at the edges of a word never stop a match.
const normToken = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[‘’‚‛′`]/g, "'").replace(/[“”„‟″«»]/g, '"').replace(/[‐‑‒–—―−]/g, '-')
  .replace(/^[^\p{L}\p{N}$₹€£#@]+/u, '').replace(/[^\p{L}\p{N}%]+$/u, '');
const tokensOf = (t) => String(t ?? '').split(/\s+/).map(normToken).filter(Boolean);

/** Start index of `text` on the page (the occurrence nearest `near`), or -1. */
function locate(words, text, near) {
  const want = tokensOf(text);
  if (!want.length) return { start: -1, end: -1 };
  const idx = [];
  const toks = [];
  words.forEach((w, i) => {
    const t = normToken(w[0]);
    if (t) {
      idx.push(i);
      toks.push(t);
    }
  });
  let best = null;
  for (let j = 0; j + want.length <= toks.length; j += 1) {
    if (want.every((t, k) => toks[j + k] === t) && (best === null || (Number.isFinite(near) && Math.abs(idx[j] - near) < Math.abs(idx[best] - near)))) best = j;
    if (best !== null && !Number.isFinite(near)) break;
  }
  return best === null ? { start: -1, end: -1 } : { start: idx[best], end: idx[best + want.length - 1] + 1 };
}

/** One box per line for words start..end (as the server draws the marker). */
function lineRects(words, start, end) {
  const lines = [];
  let cur = null;
  for (let i = start; i < end; i += 1) {
    const [, x, y, w, h] = words[i];
    const cy = y + h / 2;
    if (cur && Math.abs(cy - cur.cy) <= Math.max(h, cur.h) * 0.5 && x >= cur.lastX - 2) {
      cur.x1 = Math.max(cur.x1, x + w);
      cur.y0 = Math.min(cur.y0, y);
      cur.y1 = Math.max(cur.y1, y + h);
      cur.lastX = x;
    } else {
      cur = { x0: x, y0: y, x1: x + w, y1: y + h, cy, h, lastX: x };
      lines.push(cur);
    }
  }
  return lines.map((l) => [l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0]);
}

/** The word under a click (CSS px of the page), else the nearest one. */
function wordAt(words, x, y) {
  let best = -1;
  let bestD = Infinity;
  words.forEach(([, wx, wy, ww, wh], i) => {
    const d = Math.hypot(Math.max(wx - x, 0, x - (wx + ww)), Math.max(wy - y, 0, y - (wy + wh)) * 2);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

const spokenWords = (narration) => [...new Set(String(narration).split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter((w) => w.length > 1))];

export function openPagePicker(item, d, scene, done) {
  const n = d.scenes.findIndex((s) => s.id === scene.id) + 1;
  const faceFirst = d.presenter.mode === 'camera' || d.presenter.mode === 'avatar';
  const existing = scene.page ?? null;
  const state = {
    asset: scene.clip === 'page' ? scene.clipAsset : null,
    page: null,
    marks: (existing?.marks ?? []).map((m) => ({ ...m })),
    stamps: (existing?.stamps ?? []).map((s) => ({ ...s })),
    type: existing?.type ? { ...existing.type } : null,
    click: existing?.click ? { ...existing.click, stamp: existing.click.stamp ? { ...existing.click.stamp } : null } : null,
    // What a click on the still chooses: a line to highlight, the field to type into, the button to press.
    mode: 'mark',
    pending: null,
  };
  let onResize = null;
  const close = modal('Real web page for this point', html`
    <p class="small"><strong>Point ${n}</strong> <span class="badge">${scene.role}</span> ${scene.onScreen}<span class="help">${scene.narration}</span></p>
    <p class="small muted">The page is captured once in a clean browser (no logins), its cookie banner declined. In the video the lines you choose are highlighted as you say them, with the source named on screen. Emails, phone numbers and photos the app finds are hidden; it can miss some (text drawn as a picture, a small face), so look the page over before you tick the privacy box.</p>
    <div class="card">
      <h4>1 · The page</h4>
      <div class="grid g2">
        <label class="field"><span>Source</span><select name="source">${d.sources.map((s) => html`<option value="${s.id}">${s.publisher} — ${s.title}</option>`)}<option value="">Another web address…</option></select></label>
        <label class="field" data-url-row hidden><span>Web address</span><input name="url" type="url" placeholder="https://…"></label>
        <label class="field"><span>Start the capture at (optional)</span><input name="top" maxlength="200" placeholder="a heading or a line on the page"></label>
      </div>
      <div class="row"><button class="btn" data-capture type="button">Capture page</button>${d.files.pages?.length ? html`<label class="field small"><span>…or a page captured before</span><select name="earlier"><option value="">—</option>${d.files.pages.map((p) => html`<option value="${p.id}">${p.original_name}</option>`)}</select></label>` : ''}</div>
      <p class="small muted" data-page-info></p>
    </div>
    <div class="card" data-step2 hidden>
      <h4>2 · Lines to highlight <span class="small muted">(click the first word, then the last word of a line — up to ${MAX_MARKS})</span></h4>
      <div class="page-pick" data-pick><img data-still alt="The captured page"><div class="pp-layer" data-layer></div></div>
      <div data-marks></div>
      <h4>Stamps <span class="small muted">(up to ${MAX_STAMPS}, after a highlight: "Spam folder", "Unacceptable")</span></h4>
      <div data-stamps></div>
      <button class="btn sm" data-add-stamp type="button">Add a stamp</button>
      <h4>Typing and a click <span class="small muted">(optional: a re-creation of what a source says was typed and sent — the clip is tagged "Re-creation"; the live page is never filled in)</span></h4>
      <div class="row small"><span>A click on the page chooses</span>
        <label class="check small"><input type="radio" name="pick" value="mark" checked><span>a line to highlight</span></label>
        <label class="check small"><input type="radio" name="pick" value="field"><span>the form field to type into</span></label>
        <label class="check small"><input type="radio" name="pick" value="button"><span>the button to press</span></label></div>
      <div data-type></div>
      <div data-click></div>
      <h4>3 · How it plays</h4>
      ${faceFirst ? html`<div class="row"><label class="check small"><input type="radio" name="show" value="half" ${scene.layout === 'face' ? '' : 'checked'}><span>Half screen — you on top, the page below</span></label><label class="check small"><input type="radio" name="show" value="full" ${scene.layout === 'face' ? 'checked' : ''}><span>Full screen — the page over your face, your voice goes on</span></label></div>` : ''}
      <label class="check field small"><input type="checkbox" name="blurImages" ${existing?.blurImages === false ? '' : 'checked'}><span>Hide the photos on the page (recommended: people in news photos, ads)</span></label>
      <label class="check field small"><input type="checkbox" name="coverFields" ${existing?.coverFields === false ? '' : 'checked'}><span>Empty form fields the live page filled in (e.g. today's date in a form)</span></label>
      <label class="check field small" data-privacy-row><input type="checkbox" name="privacy"><span>I looked at this page: no private person's name, email, phone number or face is readable on it.</span></label>
      <div class="row"><button class="btn" data-preview type="button">Preview</button><button class="btn primary" data-save type="button">Use this page</button></div>
      <div class="stock-grid" data-frames></div>
    </div>`.toString(), {
    wide: true,
    onClose: () => { if (onResize) window.removeEventListener('resize', onResize); },
    onMount: (root) => {
      const $ = (sel) => root.querySelector(sel);
      const sourceSel = $('[name=source]');
      const toggleUrl = () => { $('[data-url-row]').hidden = sourceSel.value !== ''; };
      sourceSel.onchange = toggleUrl;
      if (existing?.sourceId) sourceSel.value = existing.sourceId;
      if (!d.sources.length) sourceSel.value = '';
      toggleUrl();
      const said = spokenWords(scene.narration);
      // Each change makes new lists and items: a preview already sent keeps the spec it was sent with.
      const setAt = (list, i, patch) => list.map((x, k) => (k === i ? { ...x, ...patch } : x));
      const dropAt = (list, i) => list.filter((_, k) => k !== i);

      const draw = () => {
        const words = state.page?.words ?? [];
        const img = $('[data-still]');
        const layer = $('[data-layer]');
        if (!state.page || !img.naturalWidth) return;
        const k = img.clientWidth / state.page.css.w;
        // Boxes are placed through the style object: the dashboard's CSP blocks style="" in markup
        // (the boxes were silently left unplaced, found by a browser check on 15 Oct).
        const boxes = [];
        const box = ([x, y, w, h], cls) => {
          const s = document.createElement('span');
          s.className = cls;
          Object.assign(s.style, { left: `${x * k}px`, top: `${y * k}px`, width: `${w * k}px`, height: `${h * k}px` });
          boxes.push(s);
        };
        // What the video hides, shown greyed here.
        const hidden = [...state.page.blurred.pii, ...($('[name=blurImages]').checked ? state.page.blurred.images : []), ...($('[name=coverFields]').checked ? state.page.blurred.fields : [])];
        for (const b of hidden) box(b, 'pp-hidden');
        state.marks = state.marks.map((m) => {
          const at = locate(words, m.text, m.near);
          if (at.start >= 0) for (const r of lineRects(words, at.start, at.end)) box(r, 'pp-mark');
          return { ...m, missing: at.start < 0 };
        });
        // A word is [text, x, y, w, h, block]: its box is the four numbers after the text.
        if (state.pending !== null && words[state.pending]) box(words[state.pending].slice(1, 5), 'pp-start');
        (state.page.fields ?? []).forEach((f, i) => { if (state.mode === 'field' || state.type?.field === i) box(f, `pp-field${state.type?.field === i ? ' on' : ''}`); });
        (state.page.buttons ?? []).forEach((b) => {
          const on = Boolean(state.click) && tokensOf(b[4]).join(' ') === tokensOf(state.click.text).join(' ');
          if (state.mode === 'button' || on) box(b, `pp-button${on ? ' on' : ''}`);
        });
        layer.replaceChildren(...boxes);
        mount($('[data-marks]'), state.marks.length ? html`<ol class="small">${state.marks.map((m, i) => html`<li class="${m.missing ? 'bad' : ''}">"${m.text}"${m.missing ? ' — not on this page' : ''}
          <label class="small">start on the word <select data-mark-word="${i}"><option value="">— spread over the point —</option>${said.map((w) => html`<option ${m.word === w ? 'selected' : ''}>${w}</option>`)}</select></label>
          <select data-mark-style="${i}" title="How it is shown"><option value="marker">highlighter</option><option value="box" ${m.style === 'box' ? 'selected' : ''}>box (a button, a link)</option></select>
          <button class="btn sm ghost" data-mark-del="${i}" type="button">Remove</button></li>`)}</ol>` : html`<p class="small muted">No line chosen yet.</p>`);
        root.querySelectorAll('[data-mark-del]').forEach((b) => { b.onclick = () => { state.marks = dropAt(state.marks, Number(b.dataset.markDel)); draw(); }; });
        root.querySelectorAll('[data-mark-word]').forEach((s) => { s.onchange = () => { state.marks = setAt(state.marks, Number(s.dataset.markWord), { word: s.value || undefined }); }; });
        root.querySelectorAll('[data-mark-style]').forEach((s) => { s.onchange = () => { state.marks = setAt(state.marks, Number(s.dataset.markStyle), { style: s.value === 'box' ? 'box' : undefined }); }; });
        mount($('[data-stamps]'), html`${state.stamps.map((s, i) => html`<div class="row small"><input data-stamp-text="${i}" value="${s.text}" maxlength="28"><select data-stamp-kind="${i}">${STAMP_KINDS.map(([v, l]) => html`<option value="${v}" ${s.kind === v ? 'selected' : ''}>${l}</option>`)}</select><button class="btn sm ghost" data-stamp-del="${i}" type="button">Remove</button></div>`)}`);
        root.querySelectorAll('[data-stamp-text]').forEach((el) => { el.oninput = () => { state.stamps = setAt(state.stamps, Number(el.dataset.stampText), { text: el.value }); }; });
        root.querySelectorAll('[data-stamp-kind]').forEach((el) => { el.onchange = () => { state.stamps = setAt(state.stamps, Number(el.dataset.stampKind), { kind: el.value }); }; });
        root.querySelectorAll('[data-stamp-del]').forEach((b) => { b.onclick = () => { state.stamps = dropAt(state.stamps, Number(b.dataset.stampDel)); draw(); }; });
        const wordSelect = (name, chosen, none) => html`<select data-${name}><option value="">${none}</option>${said.map((w) => html`<option ${chosen === w ? 'selected' : ''}>${w}</option>`)}</select>`;
        mount($('[data-type]'), state.type ? html`<div class="small"><strong>Typed into field ${state.type.field + 1}</strong>${(state.page.fields ?? [])[state.type.field] ? '' : html` <span class="bad">— not on this page</span>`}
          <label class="field"><span>The text, as the source quotes it (2–400 letters)</span><textarea data-type-text maxlength="400" rows="3">${state.type.text ?? ''}</textarea></label>
          <label class="small">start typing on the word ${wordSelect('type-word', state.type.word, '— after the highlights —')}</label>
          <button class="btn sm ghost" data-type-del type="button">No typing</button></div>` : html`<p class="small muted">${state.mode === 'field' ? 'Click the form field on the page.' : 'No typing.'}</p>`);
        mount($('[data-click]'), state.click ? html`<div class="small"><strong>Then pressed: "${state.click.text}"</strong>
          <label class="small">on the word ${wordSelect('click-word', state.click.word, '— after the typing —')}</label>
          <label class="small">stamp beside it <input data-click-stamp maxlength="28" placeholder="e.g. Submitted" value="${state.click.stamp?.text ?? ''}"></label>
          <select data-click-kind>${STAMP_KINDS.map(([v, l]) => html`<option value="${v}" ${(state.click.stamp?.kind ?? 'warn') === v ? 'selected' : ''}>${l}</option>`)}</select>
          <button class="btn sm ghost" data-click-del type="button">No click</button></div>` : html`<p class="small muted">${state.mode === 'button' ? 'Click the button on the page (or its first and last word).' : 'No click.'}</p>`);
        $('[data-type-text]')?.addEventListener('input', (ev) => { state.type = { ...state.type, text: ev.target.value }; });
        $('[data-type-word]')?.addEventListener('change', (ev) => { state.type = { ...state.type, word: ev.target.value || undefined }; });
        $('[data-type-del]')?.addEventListener('click', () => { state.type = null; draw(); });
        $('[data-click-word]')?.addEventListener('change', (ev) => { state.click = { ...state.click, word: ev.target.value || undefined }; });
        $('[data-click-stamp]')?.addEventListener('input', (ev) => { state.click = { ...state.click, stamp: { text: ev.target.value, kind: $('[data-click-kind]').value } }; });
        $('[data-click-kind]')?.addEventListener('change', (ev) => { state.click = { ...state.click, stamp: { text: $('[data-click-stamp]').value, kind: ev.target.value } }; });
        $('[data-click-del]')?.addEventListener('click', () => { state.click = null; draw(); });
      };

      // The privacy look: once per capture, and again when photos or filled-in fields are to show.
      const privacyNeeded = () => !state.asset?.privacy_checked || !$('[name=blurImages]').checked || !$('[name=coverFields]').checked;
      const showPrivacy = () => {
        const row = $('[data-privacy-row]');
        row.hidden = !privacyNeeded();
        if (!row.hidden) $('[name=privacy]').checked = false;
      };
      const showPage = async (asset) => {
        const p = await api('GET', `/api/assets/${asset.id}/page`);
        state.asset = p.asset;
        state.page = p;
        state.pending = null;
        mount($('[data-page-info]'), html`<strong>${p.page.title || p.page.url}</strong> · ${p.page.words} words${p.page.truncated ? ' (the rest of the page was not kept)' : ''} · hidden: ${p.page.hidden.photos} photo(s), ${p.page.hidden.pii} email/phone, ${p.page.hidden.filledFields} filled field(s)`);
        showPrivacy();
        $('[data-step2]').hidden = false;
        const img = $('[data-still]');
        img.onload = draw;
        img.src = p.asset.url;
        if (img.complete) draw();
      };
      if (state.asset) act(null, () => showPage(state.asset));

      $('[data-capture]').onclick = (e) => act(e.target, async () => {
        const body = sourceSel.value ? { sourceId: sourceSel.value } : { url: $('[name=url]').value.trim() };
        if (!body.sourceId && !body.url) throw new Error('Choose a source or give the web address');
        body.top = $('[name=top]').value.trim() || undefined;
        e.target.textContent = 'Capturing… (about 15 s)';
        try {
          const r = await api('POST', `/api/content/${item.id}/pages/capture`, body);
          state.marks = [];
          await showPage(r.asset);
        } finally {
          e.target.textContent = 'Capture page';
        }
      }, 'Page captured — click the first and last word of a line to highlight it');
      $('[name=earlier]')?.addEventListener('change', (ev) => { if (ev.target.value) act(null, () => showPage({ id: ev.target.value })); });

      $('[data-pick]').addEventListener('click', (ev) => {
        if (!state.page) return;
        const img = $('[data-still]');
        const r = img.getBoundingClientRect();
        const k = state.page.css.w / img.clientWidth;
        const [px, py] = [(ev.clientX - r.left) * k, (ev.clientY - r.top) * k];
        const hit = (b) => px >= b[0] && px <= b[0] + b[2] && py >= b[1] && py <= b[1] + b[3];
        if (state.mode === 'field') {
          const f = (state.page.fields ?? []).findIndex(hit);
          if (f < 0) return toast('That is not a form field: click inside the box you want typed into', 'bad');
          state.type = { ...(state.type ?? { text: '' }), field: f };
          return draw();
        }
        if (state.mode === 'button') {
          const b = (state.page.buttons ?? []).find(hit);
          if (b) {
            state.click = { ...(state.click ?? {}), text: String(b[4]).slice(0, 60) };
            state.pending = null;
            return draw();
          }
        }
        const i = wordAt(state.page.words, px, py);
        if (i < 0) return;
        if (state.pending === null) {
          state.pending = i;
        } else {
          if (state.mode === 'button') {
            const [a, b] = [Math.min(state.pending, i), Math.max(state.pending, i)];
            state.click = { ...(state.click ?? {}), text: state.page.words.slice(a, b + 1).map((w) => w[0]).join(' ').slice(0, 60) };
          } else if (state.marks.length >= MAX_MARKS) {
            toast(`At most ${MAX_MARKS} highlights in one point`, 'bad');
          } else {
            const [a, b] = [Math.min(state.pending, i), Math.max(state.pending, i)];
            const text = state.page.words.slice(a, b + 1).map((w) => w[0]).join(' ').slice(0, 300);
            state.marks = [...state.marks, { text, near: a }];
          }
          state.pending = null;
        }
        draw();
      });
      for (const name of ['blurImages', 'coverFields']) {
        $(`[name=${name}]`).addEventListener('change', () => {
          showPrivacy();
          draw();
        });
      }
      root.querySelectorAll('[name=pick]').forEach((el) => el.addEventListener('change', () => { state.mode = el.value; state.pending = null; draw(); }));
      onResize = () => draw();
      window.addEventListener('resize', onResize);
      $('[data-add-stamp]').onclick = () => {
        if (state.stamps.length >= MAX_STAMPS) return toast(`At most ${MAX_STAMPS} stamps`, 'bad');
        state.stamps = [...state.stamps, { text: '', kind: 'ok' }];
        return draw();
      };

      const spec = () => {
        const marks = state.marks.filter((m) => !m.missing).map((m) => ({ text: m.text, ...(m.word ? { word: m.word } : {}), ...(Number.isFinite(m.near) ? { near: m.near } : {}), ...(m.style === 'box' ? { style: 'box' } : {}) }));
        const stamps = state.stamps.filter((s) => s.text.trim()).map((s) => ({ text: s.text.trim(), kind: s.kind }));
        let type;
        if (state.type) {
          const text = String(state.type.text ?? '').trim();
          if (text.length < 2) throw new Error('Write the text that was typed (as the source quotes it), or choose "No typing"');
          type = { field: state.type.field, text, ...(state.type.word ? { word: state.type.word } : {}) };
        }
        const stampText = state.click?.stamp?.text?.trim();
        const click = state.click?.text ? { text: state.click.text, ...(state.click.word ? { word: state.click.word } : {}), ...(stampText ? { stamp: { text: stampText, kind: state.click.stamp.kind ?? 'warn' } } : {}) } : undefined;
        if (!marks.length && !stamps.length && !type && !click) throw new Error('Choose at least one line on the page (click its first and last word)');
        return { ...(sourceSel.value ? { sourceId: sourceSel.value } : {}), marks, stamps, ...(type ? { type } : {}), ...(click ? { click } : {}), blurImages: $('[name=blurImages]').checked, coverFields: $('[name=coverFields]').checked };
      };
      const show = () => root.querySelector('[name=show]:checked')?.value ?? null;

      $('[data-preview]').onclick = (e) => act(e.target, async () => {
        const r = await api('POST', `/api/content/${item.id}/clips/page/preview`, { sceneId: scene.id, assetId: state.asset.id, page: spec(), show: show() });
        mount($('[data-frames]'), html`${r.frames.map((src) => html`<a class="stock-tile" href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="Preview frame"></a>`)}<p class="small muted">${r.layout}, about ${r.seconds} s${r.missing.length ? ` · not on the page: ${r.missing.join(', ')}` : ''}</p>`);
      });
      $('[data-save]').onclick = (e) => act(e.target, async () => {
        if (!state.asset) throw new Error('Capture the page first');
        const page = spec();
        if (privacyNeeded()) {
          if (!$('[name=privacy]').checked) throw new Error('Look over the page first (photos and filled-in fields too, if they will show): no private person\'s name, email, phone number or face may be readable');
          await api('POST', `/api/assets/${state.asset.id}/privacy-checked`);
        }
        const r = await api('POST', `/api/content/${item.id}/clips/page`, { sceneId: scene.id, assetId: state.asset.id, page, ...(faceFirst ? { show: show() } : {}) });
        toast(r.unchanged ? 'Nothing changed' : r.waitingFor ? `Saved — waiting for ${r.waitingFor}` : 'Page added — rendering with it now');
        close();
        await done();
      });
    },
  });
}
