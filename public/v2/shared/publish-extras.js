// R4-V2 wave 4, parity row 5: two things the v1 Publish dialog had and the v2 sheet did not, kept out of publish-sheet.js (400-line limit).
//  1. The Instagram Trial Reel choice. v1's rule is imported, not copied: the choice is offered unless the Instagram account remembers that
//     Instagram refused a Trial Reel once (details.trialReelIneligible, set by the publisher, cleared by "Try Trial Reel again" in Settings).
//  2. "Make the 90 s version": the Facebook cut for a video over the Facebook limit (POST /api/content/:id/fb-version, a content.fb_version job),
//     with its job line inside the sheet, and the words for a Publish button that has nothing to send to yet.
// Pure at import. The DOM helpers of the sheet come in as `dom` (no import cycle), the api and the jobs poller as deps.
import { canTrialReel } from '../../js/can-do.js';
import { publishDefaultsStrip } from './settings-strip.js';

const ACCOUNTS_LINK = '#/settings/accounts';

export const TRIAL_TEXT = Object.freeze({
  legend: 'Instagram: Reel or Trial Reel', legendRefused: 'Instagram: Reel type',
  normal: { title: 'Normal Reel', sub: 'Your followers and new people can see it.' },
  shared: { title: 'Trial Reel: Instagram shares it', sub: 'New people first. Instagram shows it to your followers if it does well.' },
  manual: { title: 'Trial Reel: you share it', sub: 'New people first. You share it with your followers yourself, in the Instagram app.' },
  help: 'A Trial Reel tests a video with people who do not follow you before your followers see it. If your account does not have Trial Reels yet, Instagram refuses it and the app tells you.',
  note: 'Instagram refused a Trial Reel on this account before, so this will be a normal Reel. To try Trial Reels again, press "Try Trial Reel again" in Settings, under Accounts.',
  link: 'Open Accounts',
});

/** What the Trial Reel group offers: all three choices, or only the normal Reel with a note when this account was refused before. */
export function trialOptions({ accounts = null } = {}) {
  const T = TRIAL_TEXT;
  const eligible = canTrialReel(accounts?.instagram).ok; // accounts not known: offered, as v1 did (the server refuses and remembers)
  const normal = { value: '', ...T.normal };
  if (!eligible) return { eligible, legend: T.legendRefused, options: [normal], note: T.note, link: { label: T.link, href: ACCOUNTS_LINK } };
  return { eligible, legend: T.legend, options: [normal, { value: 'SS_PERFORMANCE', ...T.shared }, { value: 'MANUAL', ...T.manual }], help: T.help };
}

/** The group: { node, value(), setVisible(on) }. value() = 'MANUAL' | 'SS_PERFORMANCE' | null (a normal Reel). */
export function buildTrial(doc, { h, optionNode }, { accounts }) {
  const o = trialOptions({ accounts });
  const radios = o.eligible ? o.options.map((opt) => {
    const key = opt.value || 'normal';
    return optionNode(doc, { type: 'radio', name: 'igTrial', value: opt.value, id: `pub-trial-${key}`, title: opt.title, sub: opt.sub, subId: `pub-trial-why-${key}`, checked: opt.value === '' });
  }) : [];
  const body = o.eligible
    ? [h(doc, 'div', { class: 'pp-publish__cards' }, ...radios.map((r) => r.label)), h(doc, 'p', { class: 'pp-publish__hint', id: 'pub-trial-help' }, o.help)]
    : [h(doc, 'p', { class: 'pp-publish__hint', id: 'pub-trial-note' }, o.note), h(doc, 'a', { class: 'pp-publish__link', href: o.link.href }, o.link.label)];
  const node = h(doc, 'fieldset', { class: 'pp-publish__group', id: 'pub-trial', hidden: true }, h(doc, 'legend', { class: 'pp-publish__legend' }, o.legend), ...body);
  return Object.freeze({
    node,
    value: () => radios.find((r) => r.input.checked)?.input.getAttribute('value') || null,
    setVisible: (on) => { node.hidden = !on; },
  });
}

// ---------- Defaults strip ----------
/** A one-line anchor linking to the Publishing rules setting (data-strip="defaults"); null when no publishing settings are known. */
export function defaultsLine(doc, h, settings) {
  const strip = publishDefaultsStrip(settings);
  if (!strip) return null;
  return h(doc, 'p', { class: 'pp-strip', 'data-tone': strip.tone }, `${strip.text} `, h(doc, 'a', { class: 'pp-strip__link', 'data-strip': 'defaults', href: strip.href }, strip.link));
}

// ---------- Make the 90 s version ----------
export const CUT_TEXT = Object.freeze({
  button: 'Make the 90 s version', busy: 'Making…', starting: 'Making the 90 s Facebook version…', announce: 'Making the 90 s Facebook version.',
  hint: 'Facebook takes Reels of 90 seconds at most. The cut is made from this video; no new render is needed.',
  failed: 'The 90 s version could not be made. Try again.', mediaFailed: 'Could not check the Facebook version. Close this window and open it again.',
  waiting: 'Waiting for the 90 s Facebook version…', nothingYet: 'Nothing can be published yet. See the reasons above.',
  laptopOnly: 'Only on the laptop', ready: 'The 90 s Facebook version is ready. Facebook is on.',
});

/** The Publish button is off while every card is off: it says why, or that the Facebook cut is being made. */
export function publishWait({ choices, making }) {
  if (choices.length === 0 || choices.some((c) => !c.disabled)) return { blocked: false, reason: '' };
  return { blocked: true, reason: making ? CUT_TEXT.waiting : CUT_TEXT.nothingYet };
}

const TERMINAL_BAD = new Set(['failed', 'cancelled']);

/**
 * The button, its job line and its messages. deps: { videoId, makeCut(id) -> { jobId }, subscribeJobs(fn) -> off, lookupJob(id) -> job, pollNow(),
 * say(text) (the sheet's one status: each state once), onState() (making started or stopped), onDone() (look at the video again) }. Returns { node, show(on), making(), stop() }.
 * The job is followed through the ONE jobs poller: a finished job arrives as a `change` event; a job that finished before the poller ever saw it
 * is found by one lookup on the first tick that does not list it. A server refusal (409: the facts were old) also looks at the video again.
 */
export function buildCut(doc, { h }, deps) {
  const { videoId, makeCut, subscribeJobs, lookupJob, pollNow, say, onState, onDone, laptop = true } = deps;
  const button = h(doc, 'button', { type: 'button', class: 'pp-dialog__btn pp-publish__btn pp-publish__cutbtn', 'data-variant': 'quiet', 'data-action': 'make-fb' }, CUT_TEXT.button);
  const live = h(doc, 'div', { class: 'pp-publish__cutlive', id: 'pub-cut-live' });
  const err = h(doc, 'p', { class: 'pp-publish__err', id: 'pub-cut-err', hidden: true });
  // The server only lets the laptop make the cut (a phone gets 403 laptop_only). On a phone the button is off up front, with the reason in
  // visible words linked to it; the server's refusal in press() stays as the fallback.
  const why = laptop ? null : h(doc, 'span', { class: 'pp-publish__why', id: 'pub-cut-why' }, CUT_TEXT.laptopOnly);
  if (!laptop) { button.setAttribute('aria-disabled', 'true'); button.setAttribute('aria-describedby', 'pub-cut-why'); }
  const node = h(doc, 'div', { class: 'pp-publish__cut', id: 'pub-cut', hidden: true }, button, ...(why ? [why] : []), live, err, h(doc, 'p', { class: 'pp-publish__hint', id: 'pub-cut-hint' }, CUT_TEXT.hint));
  let running = false;
  let jobId = null;
  let off = null;
  let looking = false;

  const stop = () => { const f = off; off = null; f?.(); };
  const rest = () => {
    running = false;
    button.removeAttribute('aria-busy');
    if (laptop) button.removeAttribute('aria-disabled');
    button.textContent = CUT_TEXT.button;
    onState();
  };
  const fail = (text) => { err.textContent = text; err.hidden = false; say(text); rest(); };
  const settle = (status) => {
    stop();
    if (TERMINAL_BAD.has(status)) { fail(CUT_TEXT.failed); return; }
    rest(); // succeeded, or gone (the poller could not look it up): either way, look at the video again
    onDone();
  };
  async function checkOnce() {
    if (looking) return;
    looking = true;
    try {
      const job = await lookupJob(jobId);
      if (off && job && job.status !== 'queued' && job.status !== 'running' && job.status !== 'paused') settle(job.status);
    } catch { /* the next tick looks again */ } finally { looking = false; }
  }
  const onJob = (ev) => {
    if (!jobId) return;
    if (ev.type === 'change') { const mine = ev.finished.find((f) => f.id === jobId); if (mine) settle(mine.status); } else if (ev.type === 'tick' && !ev.jobs.some((j) => j.id === jobId)) checkOnce();
  };

  async function press() {
    if (running || !laptop) return;
    running = true;
    err.hidden = true;
    err.textContent = '';
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-disabled', 'true');
    button.textContent = CUT_TEXT.busy;
    onState();
    try {
      const res = await makeCut(videoId);
      jobId = res?.jobId ?? null;
      if (!jobId) throw new Error(CUT_TEXT.failed);
      // silent: the sheet speaks once for each state through its one status (the line itself would speak into the inert page region)
      live.replaceChildren(h(doc, 'pp-job-status', { class: 'pp-publish__livejob', 'job-id': jobId, silent: true }, CUT_TEXT.starting));
      say(CUT_TEXT.announce);
      off = subscribeJobs(onJob);
      pollNow?.();
    } catch (e) {
      fail(String(e?.message ?? '') || CUT_TEXT.failed);
      if (e?.status === 409) onDone();
    }
  }
  button.addEventListener('click', press);
  return Object.freeze({ node, show: (on) => { node.hidden = !on; }, making: () => running, stop });
}

// ---------- Facebook cut review ----------
export const FB_REVIEW_TEXT = Object.freeze({
  legend: 'Facebook cut needs review',
  watch: 'Watch the Facebook cut',
  confirm: 'Facebook cut looks good',
  hint: 'Watch the 90 s Facebook cut to make sure the joins are clean, then confirm it.',
  confirming: 'Confirming…',
  failed: 'Could not confirm. Try again.',
});

/**
 * The review row: a link to watch the FB cut + a "Facebook cut looks good" button.
 * deps: { videoId, fbNeedsReview, fbUrl (nullable), approveFbCut(id) -> Promise, onDone() }
 * Returns { node, update({ fbNeedsReview, fbUrl }) }.
 */
export function buildFbReview(doc, { h }, deps) {
  const { videoId, approveFbCut, onDone } = deps;
  const watchLink = h(doc, 'a', { class: 'pp-publish__fbwatch', target: '_blank', rel: 'noopener' }, FB_REVIEW_TEXT.watch);
  const btn = h(doc, 'button', { type: 'button', class: 'pp-dialog__btn pp-publish__btn', 'data-action': 'fb-ok' }, FB_REVIEW_TEXT.confirm);
  const err = h(doc, 'p', { class: 'pp-publish__err', hidden: true });
  const hint = h(doc, 'p', { class: 'pp-publish__hint' }, FB_REVIEW_TEXT.hint);
  const legend = h(doc, 'p', { class: 'pp-publish__fblegend' }, h(doc, 'strong', {}, FB_REVIEW_TEXT.legend));
  const node = h(doc, 'div', { class: 'pp-publish__fbreview', id: 'pub-fb-review', hidden: true }, legend, watchLink, btn, err, hint);

  async function press() {
    if (btn.getAttribute('aria-busy')) return;
    btn.setAttribute('aria-busy', 'true');
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = FB_REVIEW_TEXT.confirming;
    err.hidden = true;
    try {
      await approveFbCut(videoId);
      onDone();
    } catch (e) {
      err.textContent = String(e?.message ?? '') || FB_REVIEW_TEXT.failed;
      err.hidden = false;
      btn.removeAttribute('aria-busy');
      btn.removeAttribute('aria-disabled');
      btn.textContent = FB_REVIEW_TEXT.confirm;
    }
  }
  btn.addEventListener('click', press);

  function update({ fbNeedsReview, fbUrl }) {
    node.hidden = !fbNeedsReview;
    if (fbUrl) watchLink.setAttribute('href', fbUrl);
    watchLink.hidden = !fbUrl;
  }
  update({ fbNeedsReview: deps.fbNeedsReview, fbUrl: deps.fbUrl });
  return Object.freeze({ node, update });
}
