// Shared UI helpers. Every interpolated value goes through esc() unless wrapped in raw().
import { STATE_LABEL as _STATE_LABEL } from './strings.js';
const CSRF = document.querySelector('meta[name="csrf-token"]')?.content ?? '';

// The server answers laptop_only with its own sentence for each route (the reason differs: backups, hooks, settings). That sentence is kept as it is, and it is
// text only: every place that shows an error message escapes it or sets textContent. This one sentence is only the fallback for an answer with no usable message.
export const LAPTOP_ONLY_TEXT = 'This can only be done on the laptop. A phone can look but not change it.';

const messageOf = (error, status) => {
  if (error?.code === 'laptop_only') return typeof error.message === 'string' && error.message.trim() ? error.message : LAPTOP_ONLY_TEXT;
  return error?.message ?? `HTTP ${status}`;
};

export class ApiError extends Error {
  constructor(error, status) {
    super(messageOf(error, status));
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

/** A link from outside the app (a source, a post) only when it is a web address: never javascript: or a file path. */
export const webUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? String(u) : null);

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
  // R4-W1: an error is announced once, assertively, in #alert-region; its visible toast is then hidden from screen readers
  // so the polite #toasts region does not read it again (without #alert-region the toast stays the announcement).
  // Clearing first makes a repeated message announce again.
  const region = kind === 'bad' ? document.getElementById('alert-region') : null;
  if (region) { el.setAttribute('aria-hidden', 'true'); region.textContent = ''; region.textContent = message; }
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => {
    el.remove();
    if (region && region.textContent === message) region.textContent = '';
  }, kind === 'bad' ? 9000 : 4500);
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

// The dialog that is open: when the next one replaces it, it still releases what it held (a camera,
// a key listener), and its close() can no longer close the newer one.
let openDialog = null;

/**
 * A dialog over the page. Esc closes it (unless `escape: false`, e.g. while recording), and the
 * keyboard focus goes into it, then back to what opened it.
 */
export function modal(title, bodyHtml, { onMount = null, wide = false, onClose = null, escape = true } = {}) {
  const root = document.getElementById('modal-root');
  openDialog?.release();
  const opener = document.activeElement;
  root.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" tabindex="-1" aria-label="${esc(title)}"${wide ? ' data-wide' : ''}><div class="spread"><h2>${esc(title)}</h2><button class="btn ghost" data-close type="button" aria-label="Close">✕</button></div><div class="modal-body">${bodyHtml}</div></div></div>`;
  const onKey = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    close();
  };
  const dialog = {
    release: () => {
      document.removeEventListener('keydown', onKey);
      if (openDialog === dialog) openDialog = null;
      onClose?.();
    },
  };
  const close = () => {
    if (openDialog !== dialog) return;
    dialog.release();
    root.innerHTML = '';
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  };
  openDialog = dialog;
  if (escape) document.addEventListener('keydown', onKey);
  root.querySelector('[data-close]').onclick = close;
  root.querySelector('.modal-backdrop').addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-backdrop')) close();
  });
  applyWidths(root);
  onMount?.(root.querySelector('.modal-body'), close);
  const box = root.querySelector('.modal');
  if (box && openDialog === dialog && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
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
// Plain-English labels for video/post states — canonical source in public/js/strings.js.
const STATE_LABEL = _STATE_LABEL;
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
  container.setAttribute('role', 'tablist');
  container.innerHTML = names.map(([k, label]) => `<button type="button" role="tab" data-tab="${esc(k)}" aria-selected="${k === initial}" class="${k === initial ? 'active' : ''}">${esc(label)}</button>`).join('');
  container.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      container.querySelectorAll('button').forEach((x) => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-selected', String(x === b));
      });
      keepTabInView(container);
      onSelect(b.dataset.tab);
    };
  });
  onSelect(initial);
  keepTabInView(container);
  edgeFade(container);
}

const fading = new WeakSet();
/**
 * A row that scrolls sideways (tabs, AI Edit steps) fades at its right edge only while something is hidden there:
 * a fade with nothing behind it would read as a cut-off last item. Sets `has-more`; the CSS draws the fade.
 * Watching a row twice (it was drawn again) only measures it again.
 */
export function edgeFade(row) {
  if (!row) return;
  const edge = () => row.classList.toggle('has-more', row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
  if (!fading.has(row)) {
    fading.add(row);
    row.addEventListener('scroll', edge, { passive: true });
    if (typeof ResizeObserver === 'function') {
      // A row drawn away (the tab redrew) gets a last size change of nothing: it stops being watched and can be freed.
      const watch = new ResizeObserver(() => (row.isConnected ? edge() : watch.disconnect()));
      watch.observe(row);
    }
    document.fonts?.ready.then(edge).catch(() => {});
  }
  edge();
}

/** The scroll behavior for a JS scroll: 'auto' (a jump) when the person asked for less motion, else 'smooth'. */
export const scrollBehavior = () => (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true ? 'auto' : 'smooth');

/** The width of the fade at the right end of a row that scrolls sideways (app.css: .tabs.has-more mask, 40 px). */
export const EDGE_FADE_PX = 40;

/**
 * A row of tabs that scrolls sideways (on a phone) shows its active tab; the page itself never moves. The active tab is brought in with room for the fade at the right end
 * (it used to stop 16 px from the end, under the 40 px fade, and read "Check|s").
 */
export function keepTabInView(row) {
  const b = row?.querySelector('button.active');
  if (!b || row.scrollWidth <= row.clientWidth) return;
  const box = row.getBoundingClientRect();
  const at = b.getBoundingClientRect();
  if (at.left < box.left) row.scrollLeft -= box.left - at.left + 16;
  else if (at.right > box.right - EDGE_FADE_PX) row.scrollLeft += at.right - box.right + EDGE_FADE_PX + 8;
}

/**
 * mount(), keeping what was typed in the old content's [data-typed] fields and where the cursor was,
 * and which <details data-open="…"> were open: a view that redraws itself every few seconds (while a
 * job runs) must not wipe a half-written line or fold up what he opened.
 */
export function remount(el, content) {
  if (!el) return;
  const typed = new Map([...el.querySelectorAll('[data-typed]')].map((f) => [f.dataset.typed, { value: f.value, focused: f === document.activeElement, start: f.selectionStart, end: f.selectionEnd }]));
  const opened = new Set([...el.querySelectorAll('details[data-open]')].filter((x) => x.open).map((x) => x.dataset.open));
  // A video he is watching (or has moved into) stays the same element, so a redraw never restarts it.
  const watched = new Map([...el.querySelectorAll('video[src]')].filter((v) => !v.paused || v.currentTime > 0).map((v) => [v.getAttribute('src'), { v, playing: !v.paused }]));
  mount(el, content);
  for (const v of el.querySelectorAll('video[src]')) {
    const was = watched.get(v.getAttribute('src'));
    if (!was) continue;
    watched.delete(v.getAttribute('src'));
    v.replaceWith(was.v);
    // Taken out of the page for a moment, a playing video pauses: it goes on from where it was.
    if (was.playing) was.v.play().catch(() => {});
  }
  for (const x of el.querySelectorAll('details[data-open]')) if (opened.has(x.dataset.open)) x.open = true;
  for (const f of el.querySelectorAll('[data-typed]')) {
    const was = typed.get(f.dataset.typed);
    if (!was || f.disabled) continue;
    if (was.value && !f.value) f.value = was.value;
    if (!was.focused) continue;
    f.focus({ preventScroll: true });
    try {
      if (was.start !== null) f.setSelectionRange(was.start, was.end);
    } catch {
      // a number field has no text cursor
    }
  }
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
