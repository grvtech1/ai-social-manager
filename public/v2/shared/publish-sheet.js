// R4-V2 P4-B3: the publish sheet. openPublish({ video, accounts, settings, posts? }, deps?) -> { dialog, closed }.
// Where (a card per platform), When (Next free slot is the default, Now, Pick a time), the one-a-day nudge, Facebook over 90 s blocked
// BEFORE anything is sent, inline errors that say what to fix and move focus to the field, live upload lines after "Now".
// The rules are the ones Wave 1 wrote and tested in public/js/publish-spacing.js and public/js/plain-errors.js: imported, never copied.
// Built from DOM calls on top of pp-dialog (no innerHTML), so it runs under node --test with the fake DOM; own pp-publish* classes
// because it renders outside #view. Pure at import: the api, the clock and the toast come in through `deps` (lazy defaults).
import { createDialog, dialogButton } from '../ui/pp-dialog.js';
import { toast as toastDefault } from '../ui/pp-toast-region.js';
import '../ui/pp-job-status.js'; // defines <pp-job-status> where custom elements exist
import { announce as announceDefault } from '../core/a11y.js';
import { query } from '../core/query.js';
import { lazyApi } from '../core/jobs.js';
import { SPACING_HOURS, zonedMs, nextFreeSlot, slotText, slotPassedText, nearbyVideos, buildPublishRequest, staleSlotAction, facebookBlock, publishButtonLabel, publishDoneText } from '../../js/publish-spacing.js';
import { plainError } from '../../js/plain-errors.js';

const PLATFORM_LABEL = Object.freeze({ youtube: 'YouTube Shorts', instagram: 'Instagram Reels', facebook: 'Facebook Reels (your Page)' });
const TEXT = Object.freeze({
  title: 'Publish this video', cancel: 'Cancel', done: 'Done', where: 'Where', when: 'When', slot: 'Next free slot', now: 'Now', pick: 'Pick a time',
  day: 'Day', time: (tz) => `Time (${tz})`, nowLine: 'Uploads start at once.', noSlot: 'No free day found. Pick a time.', planned: 'Your planned time: ',
  keepOn: 'The computer must be on at the scheduled time.', started: 'Publishing started', sending: 'Sending…', starting: 'Starting…',
  sendingStatus: 'Publishing… Keep this window open until it is done.',
  postsFailed: 'Could not check your other videos, so the one-a-day check is off.', notConnected: 'Not connected. Connect it in Settings, under Accounts.',
  none: 'No platform is switched on for this video. Turn one on in Settings, under Publishing rules.', failed: 'Could not start publishing.',
  nudge: (title, published, when) => `Within ${SPACING_HOURS} h: "${title}" (${published ? 'posted' : 'scheduled'} ${when}). One video a day works best. Move this one later?`,
});
const DEFAULT_TARGETS = Object.freeze(['youtube', 'instagram']);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- pure rules (tested in node) ----------
/** The platform cards: the video's targets, plus the Facebook Page when Instagram is a target (same rule as the server), only the enabled ones. */
export function platformChoices({ video, enabled = [], accounts = null }) {
  const targets = video.targetPlatforms?.length ? video.targetPlatforms : DEFAULT_TARGETS;
  const offered = targets.includes('instagram') && !targets.includes('facebook') ? [...targets, 'facebook'] : targets;
  const block = facebookBlock({ durationS: video.durationS, fbReady: video.fbReady, fbNeedsReview: video.fbNeedsReview });
  return offered.filter((key) => PLATFORM_LABEL[key] && enabled.includes(key)).map((key) => {
    const base = { key, label: PLATFORM_LABEL[key], checked: false, disabled: true, reason: '', fix: null };
    if (key === 'facebook' && block.blocked) return { ...base, reason: block.reason, fix: block.fix };
    if (accounts && accounts[key]?.status !== 'connected') return { ...base, reason: TEXT.notConnected };
    return { ...base, checked: true, disabled: false };
  });
}

/** What the click does: 'send' (body, mode), 'refresh' (the slot passed; show the new one, send nothing) or an error naming the field. */
export function submitDecision({ choice, slot, fresh, picked, platforms, trial = null, tz, now }) {
  const stale = staleSlotAction({ choice, slot, fresh, tz, now });
  if (stale === 'refresh') return { kind: 'refresh', fresh };
  const effective = stale === 'pick' ? 'pick' : choice;
  const req = buildPublishRequest({ choice: effective, slot, picked, platforms, trial, tz, now });
  if (req.error) return { kind: 'error', message: req.error, field: req.field, ...(stale === 'pick' ? { switchToPick: true } : {}) };
  return { kind: 'send', body: req.body, mode: effective === 'now' ? 'now' : 'scheduled' };
}

/** The words on the cards and on the button. `picked` = { date, time } of the Pick a time fields. */
export function sheetLabels({ slot, picked = null, tz, now, choice = 'slot', platformCount = 0 }) {
  const text = slotText(slot ?? {}, { now, tz });
  const slotLine = !slot?.date ? TEXT.noSlot : slot.planned ? `${TEXT.planned}${text}` : cap(text);
  const when = choice === 'slot' ? slot : choice === 'pick' ? picked : null;
  return { slotText: slotLine, nowText: TEXT.nowLine, button: publishButtonLabel({ choice, platformCount, whenText: when ? slotText(when, { now, tz }) : '' }) };
}

/** A close request is held while a send is in flight, but only one the page can still cancel: a non-cancelable one (a second Android
 *  back gesture) must reach pp-dialog, which then closes cleanly; the browser closes the dialog anyway. */
export const holdsClose = ({ sending, cancelable }) => Boolean(sending) && cancelable !== false;

// ---------- DOM pieces ----------
const h = (doc, tag, attrs = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : String(v));
  e.append(...kids);
  return e;
};

/** The same markup as the optionCard primitive (so its stylesheet applies), built from nodes. */
function optionNode(doc, o) {
  const input = h(doc, 'input', { type: o.type, name: o.name, value: o.value, id: o.id, 'aria-describedby': o.sub !== undefined ? o.subId : null, disabled: o.disabled });
  input.checked = Boolean(o.checked);
  const sub = o.sub !== undefined ? h(doc, 'span', { class: 'opt-sub', id: o.subId }, o.sub) : null;
  const body = h(doc, 'span', { class: 'opt-body' }, h(doc, 'span', { class: 'opt-title' }, o.title), ...(sub ? [sub] : []));
  return { label: h(doc, 'label', { class: 'opt' }, input, body), input, sub };
}

function fieldNode(doc, { id, label, type, describedBy }) {
  const input = h(doc, 'input', { class: 'input', type, id, 'aria-describedby': describedBy });
  return { box: h(doc, 'div', { class: 'field-box' }, h(doc, 'label', { class: 'field-label', for: id }, label), input), input };
}

const errNode = (doc, id) => h(doc, 'p', { class: 'pp-publish__err', id, hidden: true });
const group = (doc, legend, ...kids) => h(doc, 'fieldset', { class: 'pp-publish__group' }, h(doc, 'legend', { class: 'pp-publish__legend' }, legend), ...kids);

function buildForm(doc, { video, choices, tz }) {
  const boxes = choices.map((c) => optionNode(doc, { type: 'checkbox', name: 'pf', value: c.key, id: `pub-pf-${c.key}`, title: c.label, sub: c.reason || undefined, subId: `pub-pf-why-${c.key}`, checked: c.checked, disabled: c.disabled }));
  const radio = (value, title, sub, checked) => optionNode(doc, { type: 'radio', name: 'when', value, id: `pub-when-${value}`, title, sub, subId: `pub-${value}-text`, checked });
  const when = { slot: radio('slot', TEXT.slot, '', true), now: radio('now', TEXT.now, TEXT.nowLine, false), pick: radio('pick', TEXT.pick, undefined, false) };
  const date = fieldNode(doc, { id: 'pub-date', label: TEXT.day, type: 'date', describedBy: 'pub-when-err' });
  const time = fieldNode(doc, { id: 'pub-time', label: TEXT.time(tz), type: 'time', describedBy: 'pub-when-err' });
  const whenErr = errNode(doc, 'pub-when-err');
  const pickBox = h(doc, 'div', { class: 'pp-publish__pick', 'data-pick': true, hidden: true }, date.box, time.box, whenErr);
  const els = {
    whenErr, pfErr: errNode(doc, 'pub-pf-err'), sendErr: errNode(doc, 'pub-send-err'), status: h(doc, 'p', { class: 'pp-publish__status', id: 'pub-status' }),
    nudge: h(doc, 'p', { class: 'pp-publish__nudge', id: 'pub-nudge', hidden: true }),
  };
  const root = [
    h(doc, 'p', { class: 'pp-publish__video' }, video.title),
    group(doc, TEXT.where, h(doc, 'div', { class: 'pp-publish__cards' }, ...boxes.map((b) => b.label)), els.pfErr),
    group(doc, TEXT.when, h(doc, 'div', { class: 'pp-publish__cards' }, when.slot.label, when.now.label, when.pick.label), pickBox),
    els.nudge, els.status, els.sendErr, h(doc, 'p', { class: 'pp-publish__hint' }, TEXT.keepOn),
  ];
  return { root, boxes, when, date: date.input, time: time.input, pickBox, ...els };
}

// ---------- the sheet ----------
const fmtWhen = (iso, tz) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

const defaults = (deps) => {
  const doc = deps.doc ?? globalThis.document;
  return {
    now: Date.now, toast: toastDefault, announce: (kind, text) => announceDefault(kind, text, doc),
    send: (id, body) => lazyApi('POST', `/api/content/${encodeURIComponent(id)}/publish`, body),
    loadPosts: () => query('posts:publish', () => lazyApi('GET', '/api/posts'), { signal: null }),
    ...deps, doc,
  };
};

export function openPublish({ video, accounts = null, settings, posts = null }, deps = {}) {
  const d = defaults(deps);
  const { doc } = d;
  const tz = settings.publishing.timezone;
  const choices = platformChoices({ video, enabled: settings.publishing.platforms ?? [], accounts });
  const st = { posts: posts ?? [], slot: null, touched: false, sending: false, done: false, result: null };
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });
  let settled = false;
  // `closed` says how it ended: the result of a send that worked, else null. While a request is in flight it says nothing yet, even if
  // the dialog got closed by a path the sheet cannot hold back: the callers refresh and show the "published" moment from this answer.
  const settle = () => { if (!settled) { settled = true; resolveClosed(st.result); } };
  const form = choices.length ? buildForm(doc, { video, choices, tz }) : null;
  const primary = dialogButton(doc, { label: TEXT.title, variant: 'primary', role: 'primary', onClick: () => go() });
  const cancel = dialogButton(doc, { label: TEXT.cancel, variant: 'quiet', role: 'cancel', onClick: () => { if (!st.sending) dialog.close(); } });
  for (const b of [primary, cancel]) b.classList.add('pp-publish__btn');
  const dialog = createDialog({
    title: TEXT.title, sheet: true, closeLabel: '', doc, footer: [cancel, primary], onClose: () => { if (!st.sending) settle(); },
    content: (body) => body.append(...(form ? form.root : [h(doc, 'p', { class: 'pp-publish__none' }, TEXT.none)])),
  });
  if (!form) {
    primary.setAttribute('aria-disabled', 'true');
    dialog.open();
    return { dialog, closed };
  }

  const choice = () => ['slot', 'now', 'pick'].find((v) => form.when[v].input.checked) ?? 'slot';
  const picked = () => ({ date: form.date.value, time: form.time.value });
  const ticked = () => form.boxes.filter((b) => b.input.checked).map((b) => b.input.getAttribute('value')); // the platform key never changes: read it from the attribute
  const findSlot = (at = d.now()) => nextFreeSlot(st.posts, { contentId: video.id, now: at, time: settings.publishing.postTimes?.youtube ?? '18:30', tz, plannedAt: video.plannedAt });

  function clearErrors() {
    for (const e of [form.pfErr, form.sendErr, form.whenErr]) { e.textContent = ''; e.hidden = true; }
    for (const el of [...form.boxes.map((b) => b.input), form.date, form.time]) el.removeAttribute('aria-invalid');
    for (const b of form.boxes) { if (b.sub) b.input.setAttribute('aria-describedby', b.sub.id); else b.input.removeAttribute('aria-describedby'); }
    form.status.textContent = '';
  }

  function updateNudge() {
    const w = choice() === 'slot' ? st.slot : choice() === 'pick' ? picked() : null;
    const at = w?.date ? zonedMs(w.date, w.time, tz) : d.now();
    const near = Number.isFinite(at) ? nearbyVideos(st.posts, { contentId: video.id, at }) : [];
    form.nudge.hidden = near.length === 0;
    form.nudge.textContent = near.length ? TEXT.nudge(near[0].title, near[0].published, fmtWhen(near[0].at, tz)) : '';
  }

  /** The words and parts that follow the choices; errors stay as they are. */
  function paintLabels() {
    if (st.done) return;
    form.pickBox.hidden = choice() !== 'pick';
    const labels = sheetLabels({ slot: st.slot, picked: picked(), tz, now: d.now(), choice: choice(), platformCount: ticked().length });
    form.when.slot.sub.textContent = labels.slotText;
    primary.textContent = labels.button;
    updateNudge();
  }

  /** A change of any choice: the old messages go, the words follow the choices. */
  function sync() {
    if (st.done) return;
    clearErrors();
    paintLabels();
  }

  function syncSlot() {
    st.slot = findSlot();
    if (!st.slot.date && choice() === 'slot') form.when.pick.input.checked = true; // no usable day: start from "Pick a time"
    if (!st.touched) { form.date.value = st.slot.date; form.time.value = st.slot.time; }
  }

  function setChoice(value) {
    for (const v of ['slot', 'now', 'pick']) form.when[v].input.checked = v === value;
    sync();
  }

  /** A message beside the field that needs fixing: said (assertive), linked to the field, and the focus goes to that field. */
  function refuse(field, message) {
    const target = field === 'pf' ? (form.boxes.map((b) => b.input).find((i) => !i.disabled) ?? form.when.slot.input) : field === 'time' ? form.time : form.date;
    const err = field === 'pf' ? form.pfErr : form.whenErr;
    err.textContent = message;
    err.hidden = false;
    target.setAttribute('aria-invalid', 'true');
    if (field === 'pf') target.setAttribute('aria-describedby', `${target.getAttribute('aria-describedby') ?? ''} ${err.id}`.trim());
    target.focus();
    d.announce('assertive', message);
  }

  const errorText = (err) => {
    const text = plainError(err?.message, { contentId: video.id })?.what ?? (String(err?.message ?? '') || TEXT.failed);
    return err?.hint ? `${text} ${err.hint}` : text;
  };

  /** The failure is shown INSIDE the open sheet as text (and said), the button is back, he can press again. */
  function showSendError(err) {
    paintLabels();
    form.sendErr.textContent = errorText(err);
    form.sendErr.hidden = false;
    d.announce('assertive', form.sendErr.textContent);
    primary.focus();
  }

  function showProgress(postIds) {
    const live = h(doc, 'pp-job-status', { class: 'pp-publish__live', 'post-ids': postIds.join(',') }, TEXT.starting);
    dialog.bodyEl.replaceChildren(h(doc, 'p', { class: 'pp-publish__video' }, video.title), live);
    cancel.remove();
    primary.textContent = TEXT.done;
    primary.addEventListener('click', () => dialog.close(st.result)); // the first listener (go) now returns at once: st.done is set
    primary.focus();
    d.announce('polite', TEXT.started);
  }

  /** While a request is in flight the sheet cannot be closed or sent again: Cancel is off and says why, the button is busy, Esc is held. */
  function setSending(on) {
    st.sending = on;
    for (const [btn, name] of [[primary, 'aria-busy'], [primary, 'aria-disabled'], [cancel, 'aria-disabled']]) {
      if (on) btn.setAttribute(name, 'true'); else btn.removeAttribute(name);
    }
    if (on) {
      cancel.setAttribute('aria-describedby', form.status.id); // the visible reason
      primary.textContent = TEXT.sending;
      form.status.textContent = TEXT.sendingStatus;
      primary.focus(); // keep the focus inside the sheet, where Esc is held
    } else {
      cancel.removeAttribute('aria-describedby');
      form.status.textContent = '';
    }
  }

  async function send(decision) {
    setSending(true);
    let res = null;
    let failure = null;
    try { res = await d.send(video.id, decision.body); } catch (err) { failure = err; }
    setSending(false);
    if (failure) {
      if (dialog.isOpen()) showSendError(failure);
      else { d.announce('assertive', errorText(failure)); settle(); } // closed by a path that slipped through: the best left is to say it
      return;
    }
    st.result = { mode: decision.mode, postIds: res?.postIds ?? [] };
    st.done = true;
    if (!dialog.isOpen()) { settle(); d.toast(decision.mode === 'now' ? TEXT.started : publishDoneText(false)); return; }
    if (decision.mode === 'now') { showProgress(st.result.postIds); return; }
    dialog.close(st.result);
    d.toast(publishDoneText(false));
  }

  function go() {
    if (st.sending || st.done || primary.getAttribute('aria-disabled') === 'true') return undefined;
    const at = d.now();
    const decision = submitDecision({ choice: choice(), slot: st.slot, fresh: findSlot(at), picked: picked(), platforms: ticked(), tz, now: at });
    if (decision.kind === 'send') return send(decision);
    if (decision.kind === 'refresh') {
      st.slot = decision.fresh;
      if (!st.touched) { form.date.value = st.slot.date; form.time.value = st.slot.time; }
      sync();
      form.status.textContent = slotPassedText(slotText(st.slot, { now: at, tz }));
      primary.focus();
      return undefined;
    }
    if (decision.switchToPick) setChoice('pick');
    refuse(decision.field === 'pf' ? 'pf' : decision.field, decision.message);
    return undefined;
  }

  // Esc inside the sheet is held while sending: pp-dialog skips an Esc whose default was prevented by a widget inside it. The title, body and
  // footer listeners run before the dialog's own (bubbling). The scrim and the browser's own cancel (focus outside) are held in the capture
  // phase, which runs first on the dialog itself; if a browser does not, onClose above is the safety net.
  const holdEsc = (ev) => { if (st.sending && ev.key === 'Escape') ev.preventDefault(); };
  for (const part of [dialog.titleEl, dialog.bodyEl, dialog.footerEl]) part.addEventListener('keydown', holdEsc);
  const holdClose = (ev) => { if (holdsClose({ sending: st.sending, cancelable: ev.cancelable })) { ev.preventDefault(); ev.stopImmediatePropagation?.(); } };
  dialog.el.addEventListener('cancel', holdClose, true);
  dialog.el.addEventListener('click', (ev) => { if (ev.target === dialog.el) holdClose(ev); }, true);

  for (const b of form.boxes) b.input.addEventListener('change', sync);
  for (const v of ['slot', 'now', 'pick']) form.when[v].input.addEventListener('change', sync);
  for (const input of [form.date, form.time]) {
    const typed = () => { st.touched = true; sync(); };
    input.addEventListener('input', typed);
    input.addEventListener('change', typed);
  }
  syncSlot();
  sync();
  dialog.open();
  if (!posts) {
    Promise.resolve().then(() => d.loadPosts()).then((rows) => {
      if (!dialog.isOpen() || st.done) return;
      st.posts = Array.isArray(rows) ? rows : [];
      syncSlot();
      sync();
    }, () => { if (dialog.isOpen() && !st.done) form.status.textContent = TEXT.postsFailed; });
  }
  return { dialog, closed };
}
