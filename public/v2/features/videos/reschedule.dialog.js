// R4-V2 wave 4: "Change time" for a scheduled video (parity row 5). openReschedule({ video, scheduledAt, tz, posts?, defaultTime? }, deps?) ->
// { dialog, closed }; `closed` is { at, moved } after the time was changed and null otherwise. Built from DOM calls on top of pp-dialog (no
// innerHTML) with the same rules as the Publish sheet: a day and time that have passed are refused BEFORE anything is sent (the message sits by
// the field, focus goes to it, it is said), another video within 20 h gets the one-a-day nudge, the failure of the server is shown INSIDE the
// open dialog and said, the success is a toast (the polite region reads it) and the focus goes back to the button that opened the dialog.
// The server call is the v1 one: POST /api/content/:id/reschedule { date, time } moves every scheduled post of the video.
// Pure at import: the api, the clock, the toast and the announcer come in through `deps` (lazy defaults), so it runs under node --test.
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { toast as toastDefault } from '../../ui/pp-toast-region.js';
import { announce as announceDefault } from '../../core/a11y.js';
import { query } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { SPACING_HOURS, zonedMs, slotText, nearbyVideos } from '../../../js/publish-spacing.js';
import { plainError } from '../../../js/plain-errors.js';
import { STRINGS } from '../../strings/en.js';
import { whereToFix } from '../../shared/where-to-fix.js';

const R = STRINGS.videos.reschedule;
const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));

// ---------- the rules (pure) ----------
/** What the click does: send (the body of the request) or an error naming the field that needs fixing. `now` is ms. */
export function rescheduleDecision({ date, time, tz, now }) {
  const fail = (message, field) => Object.freeze({ kind: 'error', message, field });
  if (!date || !time) return fail(R.errors.pick, date ? 'time' : 'date');
  const at = zonedMs(date, time, tz);
  if (!Number.isFinite(at)) return fail(R.errors.pick, 'date');
  if (at <= now) return fail(R.errors.passed, 'date');
  return Object.freeze({ kind: 'send', body: Object.freeze({ date, time }), at });
}

/** The button names the result, as the Publish button does: "Move to tomorrow, 6:30 PM". */
export function rescheduleLabel({ date, time, tz, now }) {
  const when = slotText({ date, time }, { now, tz });
  return when ? fmt(R.button, { when }) : R.buttonNone;
}

/** The day and time (wall clock of `tz`) an ISO moment has; the usual time on no day when there is none. */
function splitLocal(iso, tz, defaultTime) {
  const at = Date.parse(iso ?? '');
  if (!Number.isFinite(at)) return { date: '', time: defaultTime };
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// ---------- DOM pieces ----------
const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

/** The same markup as the field primitive (so its stylesheet applies inside the dialog), built from nodes. */
function fieldNode(doc, { id, label, type, value }) {
  const input = h(doc, 'input', { class: 'input', type, id, 'aria-describedby': 'resched-err' });
  input.value = value;
  return { box: h(doc, 'div', { class: 'field-box' }, h(doc, 'label', { class: 'field-label', for: id }, label), input), input };
}
const messageNode = (doc, id, cls) => h(doc, 'p', { class: cls, id, hidden: true });
const whenOf = (iso, tz) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

const defaults = (deps) => {
  const doc = deps.doc ?? globalThis.document;
  return {
    now: Date.now, toast: toastDefault, announce: (kind, text) => announceDefault(kind, text, doc),
    send: (id, body) => lazyApi('POST', `/api/content/${encodeURIComponent(id)}/reschedule`, body),
    loadPosts: () => query('posts:publish', () => lazyApi('GET', '/api/posts'), { signal: null }),
    ...deps, doc,
  };
};

// ---------- the dialog ----------
export function openReschedule({ video, scheduledAt = null, tz, posts = null, defaultTime = '18:30' }, deps = {}) {
  const d = defaults(deps);
  const { doc } = d;
  const cur = splitLocal(scheduledAt, tz, defaultTime);
  const st = { posts: posts ?? [], sending: false, done: false, result: null };
  let settled = false;
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });
  const settle = () => { if (!settled) { settled = true; resolveClosed(st.result); } }; // the result of a change that worked, else null

  const date = fieldNode(doc, { id: 'resched-date', label: R.day, type: 'date', value: cur.date });
  const time = fieldNode(doc, { id: 'resched-time', label: fmt(R.time, { tz }), type: 'time', value: cur.time });
  const err = messageNode(doc, 'resched-err', 'pp-resched__err');
  const nudge = messageNode(doc, 'resched-nudge', 'pp-resched__nudge');
  const sendErr = messageNode(doc, 'resched-send-err', 'pp-resched__err');
  const status = h(doc, 'p', { class: 'pp-resched__status', id: 'resched-status' });
  const nowText = cur.date ? fmt(R.now, { when: slotText(cur, { now: d.now(), tz }) }) : '';
  const primary = dialogButton(doc, { label: R.buttonNone, variant: 'primary', role: 'primary', onClick: () => go() });
  const cancel = dialogButton(doc, { label: R.cancel, variant: 'quiet', role: 'cancel', onClick: () => { if (!st.sending) dialog.close(); } });
  for (const b of [primary, cancel]) b.classList.add('pp-resched__btn');
  const dialog = createDialog({
    title: R.title, sheet: true, closeLabel: '', doc, footer: [cancel, primary], onClose: () => { if (!st.sending) settle(); },
    content: (body) => body.append(
      h(doc, 'p', { class: 'pp-resched__video' }, video.title), ...(nowText ? [h(doc, 'p', { class: 'pp-resched__now' }, nowText)] : []),
      h(doc, 'div', { class: 'pp-resched__pick' }, date.box, time.box), err, nudge, status, sendErr, h(doc, 'p', { class: 'pp-resched__hint' }, R.keepOn),
    ),
  });

  const fields = () => ({ date: date.input.value, time: time.input.value, tz });
  function clearErrors() {
    for (const e of [err, sendErr]) { e.textContent = ''; e.hidden = true; }
    for (const input of [date.input, time.input]) input.removeAttribute('aria-invalid');
    status.textContent = '';
  }
  function paintLabels() {
    if (st.done) return;
    primary.textContent = rescheduleLabel({ ...fields(), now: d.now() });
    const at = zonedMs(date.input.value, time.input.value, tz);
    const near = Number.isFinite(at) ? nearbyVideos(st.posts, { contentId: video.id, at }) : [];
    nudge.hidden = near.length === 0;
    nudge.textContent = near.length ? fmt(R.nudge, { hours: SPACING_HOURS, title: near[0].title, kind: near[0].published ? R.posted : R.scheduled, when: whenOf(near[0].at, tz) }) : '';
  }
  function sync() {
    if (st.done) return;
    clearErrors();
    paintLabels();
  }

  /** A message beside the field that needs fixing: said (assertive), linked to the field, and the focus goes to it. */
  function refuse(field, message) {
    const target = field === 'time' ? time.input : date.input;
    err.textContent = message;
    err.hidden = false;
    target.setAttribute('aria-invalid', 'true');
    target.focus();
    d.announce('assertive', message);
  }
  const errorText = (e) => {
    const text = plainError(e?.message, { contentId: video.id })?.what ?? (String(e?.message ?? '') || R.errors.failed);
    return e?.hint ? `${text} ${e.hint}` : text;
  };
  // Pattern to find the mapped v2 path text inside the rewritten hint (e.g. "Settings › AI and keys › Keys").
  const HINT_LINK_RE = /Settings(?:\s*›\s*[^.!?;,›]*)+|open Automations|Automations:/;

  /** The failure is shown INSIDE the open dialog as text (and said); the button is back, he can press again. */
  function showSendError(failure) {
    paintLabels();
    const mapped = whereToFix(errorText(failure));
    const m = mapped.href ? HINT_LINK_RE.exec(mapped.text) : null;
    if (m) {
      const linkText = m[0].trimEnd();
      const prefix = mapped.text.slice(0, m.index);
      const suffix = mapped.text.slice(m.index + m[0].length);
      sendErr.replaceChildren(
        ...(prefix ? [doc.createTextNode(prefix)] : []),
        h(doc, 'a', { href: mapped.href }, linkText),
        ...(suffix ? [doc.createTextNode(suffix)] : []),
      );
    } else {
      sendErr.textContent = mapped.text;
    }
    sendErr.hidden = false;
    d.announce('assertive', mapped.text);
    primary.focus();
  }
  /** While the request is in flight the dialog cannot be closed or sent again: Cancel is off and says why, the button is busy. */
  function setSending(on) {
    st.sending = on;
    for (const [btn, name] of [[primary, 'aria-busy'], [primary, 'aria-disabled'], [cancel, 'aria-disabled']]) {
      if (on) btn.setAttribute(name, 'true'); else btn.removeAttribute(name);
    }
    if (on) {
      cancel.setAttribute('aria-describedby', status.id);
      primary.textContent = R.sending;
      status.textContent = R.sendingStatus;
      primary.focus(); // inside the dialog, where Esc is held
    } else {
      cancel.removeAttribute('aria-describedby');
      status.textContent = '';
    }
  }

  async function send(decision) {
    setSending(true);
    let res = null;
    let failure = null;
    try { res = await d.send(video.id, decision.body); } catch (e) { failure = e; }
    setSending(false);
    if (failure) {
      if (dialog.isOpen()) showSendError(failure);
      else { d.announce('assertive', errorText(failure)); settle(); } // closed by a path that slipped through: the best left is to say it
      return;
    }
    st.result = Object.freeze({ at: res?.at ?? new Date(decision.at).toISOString(), moved: res?.moved ?? null });
    st.done = true;
    const text = fmt(R.done, { when: slotText(decision.body, { now: d.now(), tz }) });
    if (dialog.isOpen()) dialog.close(st.result); else settle();
    d.toast(text);
  }
  function go() {
    if (st.sending || st.done) return undefined;
    const decision = rescheduleDecision({ ...fields(), now: d.now() });
    if (decision.kind === 'error') { refuse(decision.field, decision.message); return undefined; }
    return send(decision);
  }

  // Esc and the scrim are held while sending (the dialog closes through pp-dialog's own handlers otherwise).
  const holdEsc = (ev) => { if (st.sending && ev.key === 'Escape') ev.preventDefault(); };
  for (const part of [dialog.titleEl, dialog.bodyEl, dialog.footerEl]) part.addEventListener('keydown', holdEsc);
  const holdClose = (ev) => { if (st.sending && ev.cancelable !== false) { ev.preventDefault(); ev.stopImmediatePropagation?.(); } };
  dialog.el.addEventListener('cancel', holdClose, true);
  dialog.el.addEventListener('click', (ev) => { if (ev.target === dialog.el) holdClose(ev); }, true);

  for (const input of [date.input, time.input]) {
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
  }
  paintLabels();
  dialog.open();
  if (!posts) {
    Promise.resolve().then(() => d.loadPosts()).then((rows) => {
      if (!dialog.isOpen() || st.done) return;
      st.posts = Array.isArray(rows) ? rows : [];
      paintLabels();
    }, () => { if (dialog.isOpen() && !st.done) status.textContent = R.postsFailed; });
  }
  return { dialog, closed };
}
