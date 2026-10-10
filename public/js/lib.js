// Shared UI helpers. Every interpolated value goes through esc() unless wrapped in raw().
const CSRF = document.querySelector('meta[name="csrf-token"]')?.content ?? '';

export class ApiError extends Error {
  constructor(error, status) {
    super(error?.message ?? `HTTP ${status}`);
    this.code = error?.code;
    this.hint = error?.hint;
    this.details = error?.details;
    this.status = status;
  }
}

export async function api(method, path, body = undefined, { raw = false, headers = {} } = {}) {
  const opts = { method, headers: { 'X-CSRF-Token': CSRF, ...headers } };
  if (body !== undefined) {
    if (raw) opts.body = body;
    else {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }
  const res = await fetch(path, opts);
  let json = null;
  try {
    json = await res.json();
  } catch {
    throw new ApiError({ message: `Unexpected response (${res.status})` }, res.status);
  }
  if (!json.ok) throw new ApiError(json.error, res.status);
  return json.data;
}

/**
 * A raw upload (a recording) with progress: fetch cannot report upload progress, XHR can. Same
 * envelope and errors as api(). onProgress gets 0..1.
 */
export function apiUpload(path, body, { headers = {}, onProgress = null } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('X-CSRF-Token', CSRF);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new ApiError({ message: 'Upload failed: the connection dropped. Check Wi-Fi / Tailscale and try again.' }, 0));
    xhr.onload = () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        reject(new ApiError({ message: `Unexpected response (${xhr.status})` }, xhr.status));
        return;
      }
      if (!json.ok) reject(new ApiError(json.error, xhr.status));
      else resolve(json.data);
    };
    xhr.send(body);
  });
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
export const raw = (s) => new Raw(String(s));

/** Tagged template: escapes interpolations, flattens arrays, passes raw() through. */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += render(values[i]);
  });
  return raw(out);
}
function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

export function mount(el, content) {
  if (!el) return;
  el.innerHTML = String(content);
  applyWidths(el);
}

export function applyWidths(root) {
  root.querySelectorAll('[data-w]').forEach((e) => {
    e.style.width = `${Math.max(0, Math.min(100, Number(e.dataset.w)))}%`;
  });
}

export function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 9000 : 4500);
}

export function showError(err) {
  const msg = `${err.message}${err.hint ? ` — ${err.hint}` : ''}${Array.isArray(err.details) ? ` (${err.details.map((d) => (typeof d === 'string' ? d : d.path ? `${d.path}: ${d.message}` : d.message ?? JSON.stringify(d))).slice(0, 3).join('; ')})` : ''}`;
  toast(msg, 'bad');
}

/** Run an async action from a button: disables it, shows errors, optional success text. */
export async function act(btn, fn, success = null) {
  if (btn) btn.disabled = true;
  try {
    const r = await fn();
    if (success) toast(typeof success === 'function' ? success(r) : success);
    return r;
  } catch (err) {
    showError(err);
    return undefined;
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function modal(title, bodyHtml, { onMount = null, wide = false, onClose = null } = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"${wide ? ' data-wide' : ''}><div class="spread"><h2>${esc(title)}</h2><button class="btn ghost" data-close type="button" aria-label="Close">✕</button></div><div class="modal-body">${bodyHtml}</div></div></div>`;
  const close = () => {
    onClose?.();
    root.innerHTML = '';
  };
  root.querySelector('[data-close]').onclick = close;
  root.querySelector('.modal-backdrop').addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-backdrop')) close();
  });
  applyWidths(root);
  onMount?.(root.querySelector('.modal-body'), close);
  return close;
}

export const state = { settings: null, tz: 'Asia/Kolkata' };

export function fmtDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { timeZone: state.tz, day: 'numeric', month: 'short', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }) });
}

export function ago(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const money = (n) => `$${Number(n ?? 0).toFixed(Number(n) < 1 ? 3 : 2)}`;
export const num = (n, d = 0) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));

const STATE_TONE = {
  idea: '', researched: '', scripted: 'info', rendered: 'info', review_required: 'warn', approved: 'good', scheduled: 'good', uploading: 'info', published: 'good',
  rejected: 'bad', failed: 'bad', cancelled: '', expired: 'bad', pass: 'good', warn: 'warn', fail: 'bad', manual: 'warn', queued: '', running: 'info', succeeded: 'good',
  paused: 'warn', connected: 'good', disconnected: '', expired_token: 'bad', missed: 'warn', held_for_review: 'warn', needs_reconciliation: 'warn', uploaded_private: 'warn', uploaded_unlisted: 'info', processing_remote: 'warn', scheduled_remote: 'info', exported: 'info',
  trending: 'good', editorial_recommendation: '', audience_requested: 'info', active: 'good', changed: 'warn', retracted: 'bad', disputed: 'warn',
};
// Plain names for the states a person reads (the rest show their name without underscores).
const STATE_LABEL = { researched: 'idea researched', scripted: 'script ready', review_required: 'ready for your review' };
export const badge = (s, label = null) => html`<span class="badge ${STATE_TONE[s] ?? ''}">${label ?? STATE_LABEL[s] ?? String(s ?? '—').replace(/_/g, ' ')}</span>`;

export function field({ label, name, value = '', type = 'text', help = '', options = null, attrs = '' }) {
  let control;
  if (type === 'textarea') control = html`<textarea name="${name}" ${raw(attrs)}>${value}</textarea>`;
  else if (type === 'select') control = html`<select name="${name}" ${raw(attrs)}>${options.map((o) => html`<option value="${o.value ?? o}" ${String(o.value ?? o) === String(value) ? raw('selected') : ''}>${o.label ?? o}</option>`)}</select>`;
  else if (type === 'checkbox') return html`<label class="field check"><input type="checkbox" name="${name}" ${value ? raw('checked') : ''} ${raw(attrs)}><span>${label}${help ? html`<div class="help">${help}</div>` : ''}</span></label>`;
  else control = html`<input type="${type}" name="${name}" value="${value}" ${raw(attrs)}>`;
  return html`<label class="field"><span>${label}</span>${control}${help ? html`<div class="help">${help}</div>` : ''}</label>`;
}

/** Read a form into an object; names like "a.b.c" build nested objects; data-type casts. */
export function readForm(form) {
  const out = {};
  for (const el of form.querySelectorAll('[name]')) {
    let v;
    const t = el.dataset.type;
    if (el.type === 'checkbox') v = el.checked;
    else if (t === 'number' || el.type === 'number') v = el.value === '' ? null : Number(el.value);
    else if (t === 'lines') v = el.value.split('\n').map((x) => x.trim()).filter(Boolean);
    else if (t === 'csv') v = el.value.split(',').map((x) => x.trim()).filter(Boolean);
    else v = el.value;
    const parts = el.name.split('.');
    let cur = out;
    parts.slice(0, -1).forEach((p) => {
      cur[p] ??= {};
      cur = cur[p];
    });
    cur[parts.at(-1)] = v;
  }
  return out;
}

export function tabs(container, names, onSelect, initial = names[0][0]) {
  container.innerHTML = names.map(([k, label]) => `<button type="button" data-tab="${esc(k)}" class="${k === initial ? 'active' : ''}">${esc(label)}</button>`).join('');
  container.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      container.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      onSelect(b.dataset.tab);
    };
  });
  onSelect(initial);
}

/** Minimal markdown → HTML for reports (headings, lists, bold, code, tables, paragraphs). */
export function markdown(md) {
  const lines = String(md ?? '').split('\n');
  const out = [];
  let list = null;
  let table = null;
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/_(.+?)_/g, '<em>$1</em>');
  const flush = () => {
    if (list) out.push(`</${list}>`);
    list = null;
    if (table) out.push('</tbody></table>');
    table = null;
  };
  for (const line of lines) {
    if (/^\|.*\|$/.test(line.trim())) {
      if (/^\|[\s:-|]+\|$/.test(line.trim())) continue;
      const cells = line.trim().slice(1, -1).split('|').map((c) => inline(c.trim()));
      if (!table) {
        flush();
        out.push(`<table><thead><tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>`);
        table = true;
      } else out.push(`<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`);
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(?:\[( |x)\]\s+)?(.*)$/);
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (h) {
      flush();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (li || ol) {
      const kind = li ? 'ul' : 'ol';
      if (list !== kind) {
        flush();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${li && li[1] !== undefined ? (li[1] === 'x' ? '☑ ' : '☐ ') : ''}${inline(li ? li[2] : ol[1])}</li>`);
    } else if (!line.trim()) flush();
    else {
      flush();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  flush();
  return out.join('\n');
}
