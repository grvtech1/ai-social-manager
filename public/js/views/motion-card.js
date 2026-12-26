// A motion card as a point's clip (the 15 Oct stage in the app): a big date or number, the rules
// with the one that was missing, a timeline of dates, what people hand an AI agent, a source's
// sentence word for word, the closing question. Each part can come in on a word you say (else they are spread over the point). Look at
// three frames, then use it: the video renders with it straight away.
import { api, act, html, modal, mount, toast } from '../lib.js';

const TYPES = [
  ['big', 'Big date or number', 'One thing, big: "18 July", "2 mahine"'],
  ['rules', 'Rules list', 'Rules as a source lists them; mark the one that was missing'],
  ['timeline', 'Timeline', 'Two to four dates, lit as you say them; a bracket for the gap'],
  ['access', 'What AI can reach', 'Tiles round an AI agent; a risky one turns red'],
  ['quote', 'Quote from a source', 'A sentence of a source, word for word, highlighted as you say it (when its page cannot be shown)'],
  ['end', 'Closing question', 'Your question, the call to comment, the sources under it'],
];
const ICONS = [['mail', 'Email'], ['globe', 'Browser'], ['file-text', 'Files'], ['wallet', 'Card / wallet'], ['message-square', 'Chat'], ['calendar', 'Calendar'], ['camera', 'Camera'], ['image', 'Photos'], ['smartphone', 'Phone'], ['laptop', 'Laptop'], ['users', 'Contacts'], ['key-round', 'Passwords'], ['lock', 'Lock'], ['mic', 'Mic'], ['map', 'Location'], ['shopping-cart', 'Shopping'], ['receipt', 'Bills'], ['bot', 'AI'], ['code', 'Code'], ['server', 'Server'], ['notebook-pen', 'Notes']];
const LIMITS = { rules: [2, 5], events: [2, 4], access: [2, 6] };

/** A new card of a type, with example parts to replace. */
function blank(type) {
  if (type === 'big') return { type, kicker: '', value: '', sub: '' };
  if (type === 'rules') return { type, title: 'Rules', items: [{ text: '' }, { text: '' }] };
  if (type === 'timeline') return { type, events: [{ date: '', what: '' }, { date: '', what: '' }] };
  if (type === 'access') return { type, title: 'What we send to the AI', items: [{ label: 'Email', icon: 'mail' }, { label: 'Browser', icon: 'globe' }] };
  if (type === 'quote') return { type, text: '' };
  return { type: 'end', question: '', cta: 'Comment mein batao' }; // hinglish-ok: default CTA text for a motion card — this is video content, not UI
}

/** A copy of `obj` with `value` at `path` ("items.1.text"); empty text removes the key. */
function setPath(obj, path, value) {
  const [head, ...rest] = path.split('.');
  const key = /^\d+$/.test(head) ? Number(head) : head;
  const copy = Array.isArray(obj) ? [...obj] : { ...obj };
  if (rest.length) copy[key] = setPath(obj?.[key] ?? (/^\d+$/.test(rest[0]) ? [] : {}), rest.join('.'), value);
  else if (value === '' || value === undefined) delete copy[key];
  else copy[key] = value;
  return copy;
}

/** What is sent: empty optional texts dropped, numbers as numbers. */
function cleaned(spec) {
  const trim = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null));
  const out = trim(spec);
  for (const k of ['items', 'events']) if (out[k]) out[k] = out[k].map(trim);
  if (out.gap) out.gap = trim({ ...out.gap, from: Number(out.gap.from), to: Number(out.gap.to) });
  if (out.warn) out.warn = trim(out.warn);
  if (out.warn && !out.warn.text) delete out.warn;
  return out;
}

const spokenWords = (narration) => [...new Set(String(narration).split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter((w) => w.length > 1))];

export function openMotionPicker(item, d, scene, done) {
  const n = d.scenes.findIndex((s) => s.id === scene.id) + 1;
  const faceFirst = d.presenter.mode === 'camera' || d.presenter.mode === 'avatar';
  const said = spokenWords(scene.narration);
  let spec = scene.motion ? structuredClone(scene.motion) : blank('rules');
  const close = modal('Motion card for this point', html`
    <p class="small"><strong>Point ${n}</strong> <span class="badge">${scene.role}</span><span class="help">${scene.narration}</span></p>
    <p class="small muted">An animated card instead of a page: each part comes in on the word you choose (else they are spread over the point), with a soft pop. Only write what the sources say.</p>
    <div class="card">
      <h4>1 · Kind</h4>
      <div class="row small">${TYPES.map(([v, l, help]) => html`<label class="check small" title="${help}"><input type="radio" name="mtype" value="${v}"><span>${l}</span></label>`)}</div>
      <p class="small muted" data-type-help></p>
    </div>
    <div class="card"><h4>2 · What it shows</h4><div data-form></div></div>
    <div class="card">
      <h4>3 · How it plays</h4>
      <label class="field small"><span>Source named on screen (optional)</span><select name="source"><option value="">—</option>${d.sources.map((s) => html`<option value="${s.id}">${s.publisher} — ${s.title}</option>`)}</select></label>
      ${faceFirst ? html`<div class="row"><label class="check small"><input type="radio" name="show" value="half" ${scene.layout === 'face' ? '' : 'checked'}><span>Half screen — you on top, the card below</span></label><label class="check small"><input type="radio" name="show" value="full" ${scene.layout === 'face' ? 'checked' : ''}><span>Full screen — the card over your face, your voice goes on</span></label></div>` : ''}
      <div class="row"><button class="btn" data-preview type="button">Preview</button><button class="btn primary" data-save type="button">Use this card</button></div>
      <div class="stock-grid" data-frames></div>
    </div>`.toString(), {
    wide: true,
    onMount: (root) => {
      const $ = (sel) => root.querySelector(sel);
      const wordSel = (path, chosen, none = '— spread over the point —') => html`<select data-k="${path}"><option value="">${none}</option>${said.map((w) => html`<option ${chosen === w ? 'selected' : ''}>${w}</option>`)}</select>`;
      const textIn = (path, value, max, placeholder = '') => html`<input data-k="${path}" maxlength="${max}" value="${value ?? ''}" placeholder="${placeholder}">`;
      const listButtons = (key, min, max, i) => html`${(spec[key]?.length ?? 0) > min ? html`<button class="btn sm ghost" data-del="${key}.${i}" type="button">Remove</button>` : ''}`;
      const addButton = (key, max, label) => ((spec[key]?.length ?? 0) < max ? html`<button class="btn sm" data-add="${key}" type="button">${label}</button>` : '');

      const form = () => {
        const t = spec.type;
        if (t === 'big') {
          return html`<div class="grid g2">
            <label class="field"><span>Small line above (optional)</span>${textIn('kicker', spec.kicker, 40, 'Test ke dauran')}</label>
            <label class="field"><span>The big text</span>${textIn('value', spec.value, 24, '18 July')}</label>
            <label class="field"><span>Line under it (optional)</span>${textIn('sub', spec.sub, 80, 'raat ko, ek automated test mein')}</label>
            <label class="field"><span>Comes in on the word</span>${wordSel('word', spec.word, '— at the start —')}</label></div>`;
        }
        if (t === 'rules') {
          return html`<label class="field"><span>Title</span>${textIn('title', spec.title, 40, 'Test ke rules')}</label>
            <ol class="small">${(spec.items ?? []).map((it, i) => html`<li><div class="row">${textIn(`items.${i}.text`, it.text, 40, 'Login mat karna')}
              <label class="small">on ${wordSel(`items.${i}.word`, it.word)}</label>
              <label class="check small"><input type="checkbox" data-flag="items.${i}.missing" ${it.missing ? 'checked' : ''}><span>missing (it was not in the rules)</span></label>
              ${listButtons('items', LIMITS.rules[0], LIMITS.rules[1], i)}</div>
              ${it.missing ? html`<div class="row small">tag ${textIn(`items.${i}.tag`, it.tag, 24, 'Never written')} <label class="small">on ${wordSel(`items.${i}.tagWord`, it.tagWord, '— after its rule —')}</label></div>` : ''}</li>`)}</ol>
            ${addButton('items', LIMITS.rules[1], 'Add a rule')}`;
        }
        if (t === 'timeline') {
          const ev = spec.events ?? [];
          return html`<ol class="small">${ev.map((e, i) => html`<li><div class="row">${textIn(`events.${i}.date`, e.date, 16, '18 July')} ${textIn(`events.${i}.what`, e.what, 40, 'Fake tip submit hui')}
              <label class="small">on ${wordSel(`events.${i}.word`, e.word)}</label>${listButtons('events', LIMITS.events[0], LIMITS.events[1], i)}</div></li>`)}</ol>
            ${addButton('events', LIMITS.events[1], 'Add a date')}
            <label class="check field small"><input type="checkbox" data-gap ${spec.gap ? 'checked' : ''}><span>A bracket for the gap between two dates</span></label>
            ${spec.gap ? html`<div class="row small">from <select data-k="gap.from">${ev.map((e, i) => html`<option value="${i}" ${Number(spec.gap.from) === i ? 'selected' : ''}>${e.date || `date ${i + 1}`}</option>`)}</select>
              to <select data-k="gap.to">${ev.map((e, i) => html`<option value="${i}" ${Number(spec.gap.to) === i ? 'selected' : ''}>${e.date || `date ${i + 1}`}</option>`)}</select>
              ${textIn('gap.text', spec.gap.text, 20, '~2 mahine')} <label class="small">on ${wordSel('gap.word', spec.gap.word, '— after the last date —')}</label></div>` : ''}`;
        }
        if (t === 'access') {
          return html`<label class="field"><span>Title</span>${textIn('title', spec.title, 40)}</label>
            <ol class="small">${(spec.items ?? []).map((it, i) => html`<li><div class="row">${textIn(`items.${i}.label`, it.label, 16, 'Email')}
              <select data-k="items.${i}.icon">${ICONS.map(([v, l]) => html`<option value="${v}" ${it.icon === v ? 'selected' : ''}>${l}</option>`)}</select>
              <label class="small">on ${wordSel(`items.${i}.word`, it.word)}</label>
              <label class="check small"><input type="checkbox" data-flag="items.${i}.hot" ${it.hot ? 'checked' : ''}><span>risky (turns red)</span></label>
              ${it.hot ? html`<label class="small">red on ${wordSel(`items.${i}.hotWord`, it.hotWord, '— just after it —')}</label>` : ''}
              ${listButtons('items', LIMITS.access[0], LIMITS.access[1], i)}</div></li>`)}</ol>
            ${addButton('items', LIMITS.access[1], 'Add a tile')}
            <div class="row small"><label class="field"><span>Warning at the end (optional)</span>${textIn('warn.text', spec.warn?.text, 30, 'Information leak')}</label>
              <label class="small">on ${wordSel('warn.word', spec.warn?.word, '— after the tiles —')}</label></div>`;
        }
        if (t === 'quote') {
          return html`<label class="field"><span>The sentence, copied word for word from the source (up to 200 letters)</span><textarea data-k="text" maxlength="200" rows="3">${spec.text ?? ''}</textarea></label>
            <div class="grid g2"><label class="field"><span>Who said it (optional)</span>${textIn('who', spec.who, 60, 'Police spokesperson')}</label>
            <label class="field"><span>Comes in on the word</span>${wordSel('word', spec.word, '— at the start —')}</label></div>
            <p class="small muted">Choose its source below: the card names it, and the words are checked against that source's saved text.</p>`;
        }
        return html`<label class="field"><span>Your question (put *one word* in stars to colour it)</span>${textIn('question', spec.question, 90, 'Aap AI ko apne *email* ka access doge?')}</label>
          <div class="grid g2"><label class="field"><span>Call to comment (optional)</span>${textIn('cta', spec.cta, 40)}</label>
          <label class="field"><span>Comes in on the word</span>${wordSel('word', spec.word, '— at the start —')}</label></div>
          <p class="small muted">The sources of this video are named under it.</p>`;
      };

      const draw = () => {
        root.querySelectorAll('[name=mtype]').forEach((r) => { r.checked = r.value === spec.type; });
        mount($('[data-type-help]'), html`${TYPES.find(([v]) => v === spec.type)?.[2] ?? ''}`);
        mount($('[data-form]'), form());
        root.querySelectorAll('[data-k]').forEach((el) => {
          el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { spec = setPath(spec, el.dataset.k, el.value); });
        });
        root.querySelectorAll('[data-flag]').forEach((el) => {
          el.addEventListener('change', () => { spec = setPath(spec, el.dataset.flag, el.checked || undefined); draw(); });
        });
        root.querySelectorAll('[data-del]').forEach((b) => {
          b.onclick = () => {
            const [key, i] = b.dataset.del.split('.');
            spec = { ...spec, [key]: spec[key].filter((_, k) => k !== Number(i)) };
            if (spec.gap && key === 'events') spec = { ...spec, gap: undefined };
            draw();
          };
        });
        root.querySelectorAll('[data-add]').forEach((b) => {
          b.onclick = () => {
            const key = b.dataset.add;
            const next = key === 'events' ? { date: '', what: '' } : spec.type === 'access' ? { label: '', icon: 'mail' } : { text: '' };
            spec = { ...spec, [key]: [...(spec[key] ?? []), next] };
            draw();
          };
        });
        $('[data-gap]')?.addEventListener('change', (ev) => {
          spec = ev.target.checked ? { ...spec, gap: { from: 0, to: (spec.events?.length ?? 2) - 1, text: '' } } : { ...spec, gap: undefined };
          draw();
        });
      };
      if (spec.sourceId) $('[name=source]').value = spec.sourceId;
      root.querySelectorAll('[name=mtype]').forEach((r) => r.addEventListener('change', () => {
        if (r.value === spec.type) return;
        spec = { ...blank(r.value), ...(spec.sourceId ? { sourceId: spec.sourceId } : {}) };
        draw();
      }));
      draw();

      const body = () => {
        const source = $('[name=source]').value;
        const motion = cleaned({ ...spec, sourceId: source || undefined });
        return { sceneId: scene.id, motion, ...(faceFirst ? { show: root.querySelector('[name=show]:checked')?.value ?? null } : {}) };
      };
      $('[data-preview]').onclick = (e) => act(e.target, async () => {
        const r = await api('POST', `/api/content/${item.id}/clips/motion/preview`, body());
        mount($('[data-frames]'), html`${r.frames.map((src) => html`<a class="stock-tile" href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="Preview frame"></a>`)}<p class="small muted">${r.layout}, about ${r.seconds} s${r.notes.length ? ` · does not fit: ${r.notes.join('; ')}` : ''}</p>`);
        if (r.notes.length) toast('Some text does not fit: shorten it (see under the frames)', 'bad');
      });
      $('[data-save]').onclick = (e) => act(e.target, async () => {
        const r = await api('POST', `/api/content/${item.id}/clips/motion`, body());
        toast(r.unchanged ? 'Nothing changed' : r.waitingFor ? `Saved — waiting for ${r.waitingFor}` : 'Motion card added — rendering with it now');
        close();
        await done();
      });
    },
  });
}
