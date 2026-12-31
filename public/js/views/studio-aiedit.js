// Studio → AI Edit (the AI Edit plan's stages 1–3, before recording): the script's facts against the
// sources' own words, the Facebook cut, the storyboard — made by the AI (the free Gemini model saved in
// Setup → AI) or by the rules, each point changeable with the usual pickers — its approval
// after the captured pages' privacy look, and the recording card with the shot-by-shot teleprompter.
// Six numbered sections under one row that shows where each stands and jumps to it.
import { api, act, html, raw, remount, mount, toast, badge, fmtDate, modal, edgeFade, scrollBehavior } from '../lib.js';
import { icon } from '../icons.js';
import { openPagePicker } from './page-broll.js';
import { openMotionPicker } from './motion-card.js';
import { openTeleprompter } from './teleprompter.js';
import { mountTakes } from './studio-takes.js';
import { storyView } from './studio-story.js';
import { chatReplyHtml } from './studio-chat-reply.js';

const KIND = { face: 'Your face', page: 'Real page', quote: 'Quote card', big: 'Big value', rules: 'Rules list', timeline: 'Timeline', access: 'Access map', end: 'Closing question', own: 'Your recording', stock: 'Stock clip', ai: 'AI clip' };
const SHOW = { half: 'half screen', full: 'full screen', face: 'your face' };
const PROOF = { quoted: ['pass', 'in the source'], partial: ['warn', 'not all in the source'], review: ['warn', 'the source says something else'], unchecked: ['manual', 'no saved source text'], nothing_to_check: ['', 'no figures or dates'] };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Every word a card puts on screen, so nothing reaches the video unread.
const motionLine = (m) => [({
  big: () => `${m.kicker ? `${m.kicker} · ` : ''}Big: ${m.value}${m.sub ? ` — ${m.sub}` : ''}`,
  rules: () => `${m.title}: ${m.items.map((i) => `${i.missing ? '✗ ' : ''}${i.text}${i.tag ? ` [${i.tag}]` : ''}`).join(' · ')}`,
  timeline: () => `${m.events.map((e) => `${e.date} ${e.what}`).join(' → ')}${m.gap ? ` · bracket: ${m.gap.text}` : ''}`,
  access: () => `${m.title}: ${m.items.map((i) => `${i.hot ? '⚠ ' : ''}${i.label}`).join(' · ')}${m.warn ? ` · warning: ${m.warn.text}` : ''}`,
  end: () => `${m.question.replace(/\*/g, '')}${m.cta ? ` · ${m.cta}` : ''}`,
  quote: () => `"${m.text}"${m.who ? ` — ${m.who}` : ''}`,
})[m.type]?.() ?? m.type, m.chip ? `label: ${m.chip}` : null].filter(Boolean).join(' · ');

// ---------- Where each step stands (the row at the top) ----------

function factsStep(sb) {
  const f = sb.facts;
  const toCheck = f.claims.filter((c) => c.status === 'partial' || c.status === 'review').length + f.dates.length + f.quotes.filter((q) => q.status === 'not_in_source').length;
  const unchecked = f.claims.filter((c) => c.status === 'unchecked').length;
  const [tone, note] = !f.claims.length ? ['good', 'advice only'] : toCheck ? ['warn', `${toCheck} to check`] : unchecked ? ['', `${unchecked} without source text`] : ['good', 'all in the sources'];
  return { id: 'facts', title: 'Facts', tone, note };
}

const fbStep = (sb) => (sb.fbCut.needed
  ? { id: 'fb', title: 'Facebook cut', tone: '', note: `keeps ${sb.fbCut.sceneIds.length} of ${sb.points.length} points` }
  : { id: 'fb', title: 'Facebook cut', tone: 'good', note: `fits (~${sb.fbCut.seconds} s)` });

function storyboardStep(sb, running, unchecked) {
  const [tone, note] = running ? ['busy', 'making…'] : !sb.storyboard ? ['todo', 'make it'] : sb.storyboard.approvedAt ? ['good', 'approved'] : unchecked ? ['warn', `look at ${plural(unchecked, 'page')}`] : ['todo', 'approve it'];
  return { id: 'storyboard', title: 'Storyboard', tone, note };
}

const recordingStep = (t) => (t?.takes?.length
  ? { id: 'recording', title: 'Recording', tone: 'good', note: `${plural(t.takes.length, 'take')} in` }
  : { id: 'recording', title: 'Recording', tone: '', note: 'card + prompter' });

function takesStep(t) {
  if (!t || t.error) return { id: 'takes', title: 'Takes', tone: 'bad', note: 'could not load' };
  const running = Object.entries(t.jobs).find(([k, j]) => k !== 'face' && j && ['queued', 'running'].includes(j.status));
  const untranscribed = t.takes.filter((x) => !x.transcript).length;
  const [tone, note] = running ? ['busy', { transcribe: 'transcribing…', plan: 'choosing…', join: 'joining…' }[running[0]] ?? 'working…']
    : !t.takes.length ? ['', 'none yet']
      : untranscribed ? ['todo', `${untranscribed} to transcribe`]
        : !t.plan ? ['todo', 'choose the best']
          : !t.joined ? ['todo', 'join them'] : ['good', `joined · ${plural(t.joined.parts, 'part')}`];
  return { id: 'takes', title: 'Takes', tone, note };
}

function previewStep(p) {
  if (!p || p.error) return { id: 'preview', title: 'Quick look', tone: 'bad', note: 'could not load' };
  const [tone, note] = p.job && ['queued', 'running'].includes(p.job.status) ? ['busy', 'making…']
    : p.job?.status === 'failed' ? ['bad', 'failed']
      : !p.preview ? ['', 'not made'] : p.preview.current ? ['good', 'made'] : ['warn', 'older version'];
  return { id: 'preview', title: 'Quick look', tone, note };
}

const STEP_IDS = ['facts', 'fb', 'storyboard', 'recording', 'takes', 'preview'];
// isActive: this is the first step that needs attention — aria-current marks it for keyboard/screen-reader users.
const stepChip = (s, isActive = false) => {
  const n = STEP_IDS.indexOf(s.id) + 1;
  return html`<button type="button" class="ae-step tone-${s.tone || 'none'}" data-jump="ae-${s.id}" data-step="${s.id}" aria-label="Step ${n} of ${STEP_IDS.length}: ${s.title} — ${s.note}"${isActive ? raw(' aria-current="step"') : ''}><span class="ae-n">${s.tone === 'good' ? icon('check') : n}</span><span><b>${s.title}</b><small>${s.note}</small></span></button>`;
};
const head = (id, title) => html`<header class="ae-head"><span class="ae-n">${STEP_IDS.indexOf(id) + 1}</span><h3>${title}</h3></header>`;

// ---------- Sections ----------

function factsHtml(sb) {
  const claim = (id) => sb.claims.find((c) => c.id === id);
  if (!sb.facts.claims.length) return html`<p class="small muted">No factual claims to check (advice only).</p>`;
  return html`<ul class="ae-facts">${sb.facts.claims.map((p) => {
    const [tone, label] = PROOF[p.status] ?? ['', p.status];
    return html`<li>${tone ? badge(tone, label) : html`<span class="badge">${label}</span>`} <strong>${p.claimId}</strong> ${claim(p.claimId)?.text ?? ''}
      ${p.missing.length && p.status === 'partial' ? html`<div class="help">Not in its source: ${p.missing.join(', ')} — check it, then fix the script or the source.</div>` : ''}
      ${p.notes?.length ? html`<div class="help">Said in words, found as digits: ${p.notes.map((n) => n.text).join(', ')} — listen to the take and check they match the source.</div>` : ''}
      ${p.review?.length ? html`<div class="help">Its sentence says something else: ${p.review.map((r) => `${r.text} (${r.why})`).join('; ')} — change the script to match the source, or link a source that says it.</div>` : ''}
      ${p.quote ? html`<div class="help">${p.sourceId}: "${p.quote}"</div>` : ''}</li>`;
  })}</ul>
  ${sb.facts.dates.length ? html`<div class="alert warn small"><span><strong>The sources give different dates:</strong> ${sb.facts.dates.map((x) => `${x.claimId} says ${x.said}; ${x.sources.map((s) => `${s.publisher}: ${s.date}`).join(', ')}`).join(' · ')} — say which source gives which date, or use the primary source's.</span></div>` : ''}
  ${sb.facts.quotes.filter((q) => q.status === 'not_in_source').map((q) => html`<div class="alert danger small"><span>Point ${q.point}: the quote card's words are not in ${q.publisher}'s saved text.</span></div>`)}`;
}

function fbHtml(sb) {
  const f = sb.fbCut;
  if (!f.needed) return html`<p class="small">The whole video fits a Facebook Reel (~${f.seconds} s of 90).</p>`;
  const n = (id) => sb.points.find((p) => p.sceneId === id)?.n;
  return html`<p class="small">The video is ~${f.totalSeconds} s; Facebook Reels take 90 s at most. The Facebook version keeps points <strong>${f.sceneIds.map(n).join(', ')}</strong> (~${f.seconds} s) and leaves out ${f.dropped.map(n).join(', ')}: say the kept points so they make sense without those.</p>`;
}

// Where a point plays: your face always; half or full screen when it has a page or a card.
const LAYOUTS = [['face', 'Your face'], ['half', 'Half'], ['full', 'Full']];
// On a half screen, which half you take (the whole video). 18 Oct: his choice per video.
const SPLIT_ORDERS = [['faceTop', 'You on top'], ['clipTop', 'Clip on top']];

function splitOrderHtml(sb, running) {
  const so = sb.splitOrder;
  if (!so || so.presenter === 'none') return '';
  return html`<div class="ae-row sb-split"><span class="lbl">Half screen</span><span class="seg" role="group" aria-label="Which half you take on half-screen points">${SPLIT_ORDERS.map(([k, label]) => html`<button type="button" data-split-order="${k}" aria-pressed="${String(so.now === k)}" ${so.now === k || running ? 'disabled' : ''}>${label}</button>`)}</span>
    <span class="small muted">${so.own ? 'this video' : 'the Setup default'} · clip on top keeps a page or headline clear of the platform's caption and buttons, which cover the bottom of the screen</span></div>`;
}

// His camera clip's look (Phase 3): review 104's light polish, measured on each clip; the same with his room softly
// out of focus behind him; or the clip as recorded.
const LOOKS = [['polish', 'Light polish'], ['depth', 'Polish + depth'], ['original', 'As recorded']];
const LOOK_SAID = { polish: 'Look: light polish', depth: 'Look: light polish + depth (your room out of focus)', original: 'Look: as recorded' };

function lookHtml(sb, running) {
  if (!sb.look?.available) return '';
  return html`<div class="ae-row sb-look"><span class="lbl">Look</span><span class="seg" role="group" aria-label="The look of your camera clip">${LOOKS.map(([k, label]) => html`<button type="button" data-look="${k}" aria-pressed="${String(sb.look.now === k)}" ${sb.look.now === k || running ? 'disabled' : ''}>${label}</button>`)}</span>
    <span class="small muted">light polish = your face a little brighter and warmer, sharper, less noise, the bright wall eased (review 104's look, measured on this clip; nothing generated) · + depth = also your own room softly out of focus behind you, a touch darker, like a camera focused on your face (a few minutes more the first time; the quick look shows the polish only)</span></div>`;
}

// Card style for this video: auto (Setup's topic map), Blue & White, Pink Vivid or Neo-Pop.
const CARD_STYLES = [['auto', 'Auto'], ['blue', 'Blue & White'], ['pink', 'Pink Vivid'], ['neo', 'Neo-Pop']];
const CARD_STYLE_SAID = { auto: 'Card style: auto (from Setup)', blue: 'Card style: Blue & White', pink: 'Card style: Pink Vivid', neo: 'Card style: Neo-Pop' };

function cardStyleHtml(sb, running) {
  if (!sb.cardStyle) return '';
  const cs = sb.cardStyle;
  return html`<div class="ae-row sb-card-style"><span class="lbl">Card style</span><span class="seg" role="group" aria-label="Card style for this video">${CARD_STYLES.map(([k, label]) => html`<button type="button" data-card-style="${k}" aria-pressed="${String(cs.chosen === k)}" ${cs.chosen === k || running ? 'disabled' : ''}>${label}</button>`)}</span>
    <span class="small muted">${cs.chosen === 'auto' ? `Auto picks ${cs.label} for this topic (Setup → Creator)` : `For this video only; Auto would pick ${cs.autoLabel}`} · changing it renders the video again</span></div>`;
}

/** Earlier / later / take it out (the hook stays first, a closing call to action last, three points at least). */
function moveTools(p, running, count, lastIsCta) {
  const fixedEnd = lastIsCta && p.n === count;
  return html`<span class="sb-tools">
    <button class="icon-btn" type="button" data-move="${p.sceneId}" data-dir="up" title="Earlier" aria-label="Move point ${p.n} earlier" ${running || p.n <= 2 || fixedEnd ? 'disabled' : ''}>${icon('up')}</button>
    <button class="icon-btn" type="button" data-move="${p.sceneId}" data-dir="down" title="Later" aria-label="Move point ${p.n} later" ${running || p.n === 1 || p.n === count || fixedEnd || (lastIsCta && p.n === count - 1) ? 'disabled' : ''}>${icon('down')}</button>
    <button class="icon-btn danger" type="button" data-remove="${p.sceneId}" title="Take this point out of the script" aria-label="Take point ${p.n} out" ${running || p.n === 1 || count <= 3 ? 'disabled' : ''}>${icon('remove')}</button>
  </span>`;
}

function layoutSeg(p, running) {
  const now = p.kind === 'face' ? 'face' : p.show;
  const hasClip = p.kind !== 'face' && p.kind !== 'own';
  return html`<span class="lbl">Show</span><span class="seg" role="group" aria-label="Where point ${p.n} plays">${LAYOUTS.map(([k, label]) => html`<button type="button" data-layout="${p.sceneId}" data-to="${k}" aria-pressed="${String(now === k)}" ${now === k || running || (k !== 'face' && !hasClip) ? 'disabled' : ''} title="${k !== 'face' && !hasClip ? 'Choose a page or a card for this point first' : ''}">${label}</button>`)}</span>`;
}

function pointHtml(p, running, count = 0, lastIsCta = false) {
  const sb = p.storyboard;
  const pickers = p.kind === 'own' ? '' : html`<span class="sb-add"><button class="btn sm" data-page="${p.sceneId}" type="button" ${running ? 'disabled' : ''}>${icon('page')} Real page…</button><button class="btn sm" data-motion="${p.sceneId}" type="button" ${running ? 'disabled' : ''}>${icon('card')} Motion card…</button></span>`;
  return html`<div class="sb-point">
    <div class="sb-head"><strong class="sb-n">${p.n}</strong><span class="badge">${p.role}</span><span class="badge ${p.kind === 'face' ? '' : 'info'}">${KIND[p.kind] ?? p.kind}</span>${p.kind === 'face' ? '' : html`<span class="muted small">${SHOW[p.show]}</span>`}${sb ? html`<span class="sb-by">· ${sb.by === 'ai' ? 'AI' : 'rules'}${sb.changed ? ', changed by you' : ''}</span>` : ''}${count ? moveTools(p, running, count, lastIsCta) : ''}</div>
    <p class="sb-line">${p.narration}</p>
    ${sb?.why ? html`<p class="help">${sb.why}</p>` : ''}
    ${sb?.notes?.length ? html`<ul class="sb-notes">${sb.notes.map((x) => html`<li>${x}</li>`)}</ul>` : ''}
    ${p.page ? html`<div class="sb-page"><a href="${p.page.url}" target="_blank" rel="noopener" title="Open the capture full size"><img src="${p.page.url}" alt="Captured page" loading="lazy"></a>
      <div class="small">${p.page.name} · captured ${fmtDate(p.page.capturedAt)}<br>Highlighted: ${p.page.marks.map((m) => `"${m}"`).join(', ')}${p.page.stamps.length ? html`<br>Stamp: ${p.page.stamps.map((s) => `"${s}"`).join(', ')}` : ''}${p.page.typing ? html`<br>Typed (re-created): "${p.page.typing}"` : ''}${p.page.click ? html`<br>Pressed: "${p.page.click}"` : ''}<br>
      ${p.page.privacyChecked ? badge('pass', 'privacy looked at') : html`<button class="btn sm" data-priv="${p.page.assetId}" type="button">I looked: no private person's details on it</button>`}</div></div>` : ''}
    ${p.motion ? html`<p class="sb-card-line">${motionLine(p.motion)}</p>` : ''}
    ${count || pickers ? html`<div class="sb-controls">${count ? layoutSeg(p, running) : ''}${pickers}</div>` : ''}
  </div>`;
}

/** The quick look: a fast 540×960 preview of the current version (about a minute), then the full render as usual. */
async function mountPreview(el, id, data = null, onData = null) {
  const got = data ?? await api('GET', `/api/content/${id}/preview`);
  const { preview, job } = got;
  const making = Boolean(job && ['queued', 'running'].includes(job.status));
  remount(el, html`<div class="ql">
    ${preview ? html`<video class="preview-play" controls playsinline preload="metadata" src="${preview.url}"></video>` : ''}
    <div>
      <p class="ae-lead">A fast, small version of the video as it is now, to check the cuts, cards and captions in about a minute.</p>
      <details class="ae-help" data-open="help-preview"><summary>How it differs from the real render</summary><p>540×960, your own room instead of the studio background, no cover. It is never published; the full-quality render is the one you approve.</p></details>
      <div class="row"><button class="btn" data-preview-make type="button" ${making ? 'disabled' : ''}>${making ? html`<span class="spin" aria-hidden="true"></span> Making the preview… (it carries on in the background)` : preview ? 'Make it again' : 'Make a quick preview'}</button>${preview ? html`<span class="muted small">made ${fmtDate(preview.madeAt)}${preview.renderSeconds ? ` in ${preview.renderSeconds} s` : ''}${preview.current ? '' : ' · for an earlier version of the script'}</span>` : ''}</div>
      ${job?.status === 'failed' ? html`<div class="alert danger small"><span>The preview failed: ${job.error}</span></div>` : ''}
    </div>
  </div>`);
  onData?.(got);
  el.querySelector('[data-preview-make]').onclick = (e) => act(e.currentTarget, async () => {
    await api('POST', `/api/content/${id}/preview`);
    await mountPreview(el, id, null, onData);
  }, 'Making the preview: it shows here when it is ready');
  // While it is being made, look again every few seconds: the preview shows here by itself.
  if (making) setTimeout(() => { if (el.isConnected) mountPreview(el, id, null, onData).catch(() => {}); }, 4000);
}

function openCard(id) {
  return api('GET', `/api/content/${id}/recording-card`).then(({ card, markdown }) => {
    const file = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
    modal('Recording card', html`
      <p class="small">About ${card.seconds} s · ${card.shots.length} shots · <code>/</code> short pause · <code>//</code> long pause · <strong>bold</strong> = stress · ★ = say it exactly.${card.storyboardApproved ? '' : ' The storyboard is not approved yet: the screen notes may still change.'}</p>
      <p><a class="btn sm" href="${file}" download="recording-card.md">Download for your phone (.md)</a></p>
      <h3>Before you record</h3><ul class="small">${card.checklist.map((c) => html`<li>${c.text}</li>`)}</ul>
      ${card.fbCut.needed ? html`<p class="small"><strong>Facebook cut (~${card.fbCut.seconds} s):</strong> shots ${card.fbCut.dropped.join(', ')} are left out there.</p>` : ''}
      <h3>Shots</h3>
      <div class="sb-list">${card.shots.map((s) => html`<div class="sb-point"><div class="sb-head"><strong class="sb-n">${s.n}</strong><span class="badge">${s.role}</span>${s.exact ? html`<span class="badge warn">★ exact</span>` : ''}<span class="muted small">${[s.energy, s.pace, s.tone].filter(Boolean).join(' · ')} · ~${s.seconds} s${s.inFbCut ? '' : ' · not in the Facebook cut'}</span></div>
        <p class="sb-line">${s.cue.split(/(\*[^*]+\*)/).map((part) => (part.startsWith('*') && part.endsWith('*') && part.length > 2 ? html`<strong>${part.slice(1, -1)}</strong>` : part))}</p>
        ${s.exact && s.facts.length ? html`<p class="small">★ Say exactly: ${s.facts.join(', ')}</p>` : ''}
        ${s.quote ? html`<p class="help">Source (${s.quote.publisher}): "${s.quote.text}"</p>` : ''}
        ${s.unproven?.length ? html`<div class="alert warn small"><span>Not found in the source: ${s.unproven.join(', ')} — check it before you say it.</span></div>` : ''}
        <p class="small muted">Screen: ${s.screen}</p></div>`)}</div>`.toString(), { wide: true, onClose: () => URL.revokeObjectURL(file) });
  });
}

/** The AI Edit tab for content detail `d`; `stillShown()` is false once he moved to another tab.
 *  `preloadedTakes` may be passed from drawTabs when the takes were already fetched to determine
 *  the default tab — avoids a second round-trip on the first load. */
export async function mountAiEdit(body, d, refresh, stillShown = () => true, preloadedTakes = null) {
  const id = d.item.id;
  // All three at once, then one paint: no section shows "Loading…" and shrinks the page meanwhile.
  // When the caller already has fresh takes (first load of this video), use them directly.
  const [sb, takes, prev] = await Promise.all([
    api('GET', `/api/content/${id}/storyboard`),
    preloadedTakes ? Promise.resolve(preloadedTakes) : api('GET', `/api/content/${id}/takes`).catch((error) => ({ error })),
    api('GET', `/api/content/${id}/preview`).catch((error) => ({ error })),
  ]);
  if (!stillShown()) return;
  const running = Boolean(sb.job && ['queued', 'running'].includes(sb.job.status));
  const unchecked = sb.points.filter((p) => p.page && !p.page.privacyChecked);
  const chatRunning = Boolean(sb.chat && ['queued', 'running'].includes(sb.chat.status));
  const steps = [factsStep(sb), fbStep(sb), storyboardStep(sb, running, unchecked.length), recordingStep(takes), takesStep(takes), previewStep(prev)];
  // The first step that is not done is the one to act on next — screen readers can jump to it.
  const activeStepIdx = (() => {
    const first = steps.findIndex((s) => s.tone !== 'good');
    return first === -1 ? steps.length - 1 : first;
  })();
  // Lines the plan found in no take, still waiting for his OK to leave them out.
  const storyState = !takes.error && takes.plan?.engine === 'lines' ? storyView(takes) : null;
  const waitingCount = storyState?.waitingCount ?? 0;
  // The aiEdit field: set when the latest render was made "as recorded" without AI Edit running.
  const aiEditSkipped = !takes.error && takes.aiEdit?.ran === false ? takes.aiEdit : null;
  remount(body, html`
    <p class="ae-desc">${takes.kaggle !== false
      ? 'AI Edit cuts your takes line by line into one clean camera clip. Record in Studio, or add your phone\'s files below on this laptop: it transcribes, chooses and joins them by itself.'
      : html`AI Edit cuts your takes line by line into one clean camera clip: add your phone's files below and press the steps. <span class="ae-cloud-hint">To have it run by itself, turn on Kaggle in Setup → Advanced.</span>`}</p>
    ${aiEditSkipped ? html`<div class="alert warn ae-skipped" role="alert"><strong>AI Edit did not run for this video: ${aiEditSkipped.reason}.</strong> ${aiEditSkipped.resume}</div>` : ''}
    ${waitingCount > 0 ? html`<div class="alert warn ae-waiting" role="alert"><strong>${waitingCount === 1 ? '1 line is' : `${waitingCount} lines are`} in no take.</strong> Leave ${waitingCount === 1 ? 'it' : 'them'} out or record again and choose — AI Edit waits before it can join. <button type="button" class="btn sm" data-goto-story>See the lines below</button></div>` : ''}
    <nav class="ae-steps" aria-label="AI Edit steps">${steps.map((s, i) => stepChip(s, i === activeStepIdx))}</nav>
    <section class="ae-sec" id="ae-facts">${head('facts', 'Facts against the sources')}
      ${factsHtml(sb)}
    </section>
    <section class="ae-sec" id="ae-fb">${head('fb', 'Facebook cut (Reels ≤ 90 s)')}
      ${fbHtml(sb)}
    </section>
    <section class="ae-sec" id="ae-storyboard">${head('storyboard', 'Storyboard')}
      <p class="ae-lead">What the screen shows on each point while you speak — chosen before you record, so you know it on the day.</p>
      <details class="ae-help" data-open="help-storyboard"><summary>How it is chosen</summary><p>The real page with the line highlighted when a source says it, a card for a date or a list, your face for the hook and your opinions. Nothing renders until you approve.</p></details>
      <div class="ae-row"><label class="field small"><span>AI for the storyboard</span><select name="aiEdit"><option value="free" ${sb.ai.mode === 'free' ? 'selected' : ''}>Free Gemini · ₹0</option><option value="local" ${sb.ai.mode === 'local' ? 'selected' : ''}>Local AI (Ollama) · ₹0 · this PC</option><option value="main" ${sb.ai.mode === 'main' ? 'selected' : ''}>Main AI from Setup (may cost money)</option></select></label>
        <span class="ae-ai-note">${sb.ai.mode === 'local' ? sb.ai.localModel ? `local: ${sb.ai.localModel}; no cloud fallback` : 'choose an installed local model in Setup → AI first; otherwise the rules make it' : sb.ai.mode === 'main' ? 'the main AI of Setup (may cost money)' : !sb.ai.gemini ? 'no Gemini key in Setup → Secrets: the rules make it' : sb.ai.billed ? 'your Gemini key has billing on: the rules make it (₹0)' : 'free Gemini'}${sb.ai.lastModel ? ` · last time: ${sb.ai.lastModel}` : ''}</span></div>
      ${sb.production?.notes?.length ? html`<details class="ae-help" data-open="production-notes" open><summary>Visual plan: ${sb.production.notes.length} things to review</summary><p class="small muted">Planning notes, using estimated timing. These do not approve the video or predict views.</p><ul>${sb.production.notes.map((n) => html`<li>${n.message}</li>`)}</ul></details>` : ''}
      <div class="row">
        <button class="btn ${sb.storyboard ? '' : 'primary'}" data-make type="button" ${running ? 'disabled' : ''}>${running ? html`<span class="spin" aria-hidden="true"></span> Making the storyboard… (pages are captured one by one)` : sb.storyboard ? 'Make it again' : 'Make the storyboard'}</button>
        ${sb.storyboard && !sb.storyboard.approvedAt ? html`<button class="btn primary" data-approve type="button" ${unchecked.length || running || sb.plan?.blocked ? 'disabled' : ''}>Approve storyboard</button>${sb.plan?.blocked ? html`<span class="small muted">${sb.plan.blocked}</span>` : ''}` : ''}
        ${sb.storyboard?.approvedAt ? html`<span class="badge good">approved ${fmtDate(sb.storyboard.approvedAt)}</span>` : ''}
      </div>
      ${sb.storyboard ? html`<p class="small muted">Made ${fmtDate(sb.storyboard.madeAt)} by ${sb.storyboard.by === 'rules' ? 'the rules (the AI was not available)' : sb.storyboard.by.replace(/^ai:/, '')}. Making it again replans every point — the ones you changed yourself stay as they are.</p>` : ''}
      ${sb.job?.status === 'failed' ? html`<div class="alert danger small"><span>The last storyboard failed: ${sb.job.error}</span></div>` : ''}
      ${unchecked.length ? html`<div class="alert warn small"><span>Look over ${unchecked.length === 1 ? 'the captured page' : `the ${unchecked.length} captured pages`} before approving: no private person's name, email, phone number or face may be readable (the app hides the ones it finds; it can miss some).</span></div>` : ''}
      ${sb.points.some((p) => p.kind === 'quote') ? html`<p class="small muted">Read each quote card too: it shows a source's words as they are (no private person's name, email or phone number may be in them).</p>` : ''}
      ${splitOrderHtml(sb, running)}
      ${lookHtml(sb, running)}
      ${cardStyleHtml(sb, running)}
      <div class="sb-list">${sb.points.map((p) => pointHtml(p, running, sb.points.length, sb.points.at(-1)?.role === 'cta'))}</div>
      <div class="ae-chat"><h4>Change it in words</h4>
        <p class=”small muted”>”point 3 full screen”, “point 2 face only”, “point 4 redo” work without any AI; for a video joined from your takes, so do “speed up a bit” / “slow it down”, “make pauses longer” / “make them shorter” (or “face on …” / “b-roll on …” for one of them), “remove line 2 of point 5” / “remove the last line of point 5” / “remove this line: its words” and “restore point 5 line”. Anything else uses the AI selected above. Only the storyboard and the join change, never what you say.</p>
        <div class="ae-chat-row"><input data-chat data-typed="chat" maxlength="400" placeholder="point 3 full screen" aria-label="What to change in the storyboard" ${chatRunning ? 'disabled' : ''}><button class="btn" data-chat-send type="button" ${chatRunning || running ? 'disabled' : ''}>${chatRunning ? 'Changing…' : 'Change'}</button></div>
        ${chatReplyHtml(sb.chat, id)}</div>
    </section>
    <section class="ae-sec" id="ae-recording">${head('recording', 'Recording')}
      <p class="ae-lead">The shots in order with how to say each one, and a teleprompter that shows one line at a time right under the phone.</p>
      <div class="row"><button class="btn" data-card type="button">Recording card</button><button class="btn" data-shots type="button" title="One line at a time at the top of the laptop screen, right under the phone">Teleprompter, shot by shot</button></div>
    </section>
    <section class="ae-sec" id="ae-takes">${head('takes', 'Takes')}
      <div data-takes></div>
    </section>
    <section class="ae-sec" id="ae-preview">${head('preview', 'Quick look')}
      <div data-preview></div>
    </section>`);

  const $ = (sel) => body.querySelector(sel);
  // A step's chip follows its section when that section redraws on its own (a take switched, a preview made).
  const activeStepId = steps[activeStepIdx]?.id;
  const setStep = (s) => { const chip = $(`[data-step="${s.id}"]`); if (chip) chip.outerHTML = String(stepChip(s, s.id === activeStepId)); };
  edgeFade($('.ae-steps'));
  // "See the lines below" button in the waiting banner: scroll straight to the Takes section.
  $('[data-goto-story]')?.addEventListener('click', () => {
    document.getElementById('ae-takes')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  });
  $('.ae-steps').addEventListener('click', (e) => {
    const b = e.target.closest('[data-jump]');
    const section = b && document.getElementById(b.dataset.jump);
    if (section && body.contains(section)) section.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  });
  const showError = (sel, what, err) => mount($(sel), html`<div class="alert danger small"><span>${what} could not be shown: ${err.message}</span></div>`);
  if (prev.error) showError('[data-preview]', 'The preview', prev.error);
  else mountPreview($('[data-preview]'), id, prev, (p) => setStep(previewStep(p))).catch((err) => { if (stillShown()) showError('[data-preview]', 'The preview', err); });
  if (takes.error) showError('[data-takes]', 'The takes', takes.error);
  else mountTakes($('[data-takes]'), d, refresh, takes, (t) => { setStep(takesStep(t)); setStep(recordingStep(t)); }).catch((err) => { if (stillShown()) showError('[data-takes]', 'The takes', err); });

  $('[name=aiEdit]').onchange = (e) => act(e.target, async () => {
    await api('PUT', '/api/settings', { aiEdit: { ai: e.target.value } });
    window.dispatchEvent(new Event('app:settings-changed'));
    await mountAiEdit(body, d, refresh, stillShown);
  }, 'Saved: the next storyboard uses it');
  /** A press refused because the video changed since this page was drawn: drawn again as it is now, his text (`typed`) kept. */
  const sent = (press, typed = '') => press.catch(async (err) => {
    if (err.status === 409) {
      await refresh();
      const box = document.querySelector('[data-chat]');
      if (box && typed) box.value = typed;
    }
    throw err;
  });
  $('[data-make]').onclick = (e) => {
    if (sb.storyboard) {
      const liveIds = new Set(sb.points.map((p) => p.sceneId));
      const keptCount = (sb.storyboard.scenes ?? []).filter((s) => s.by === 'owner' && liveIds.has(s.sceneId)).length;
      const msg = keptCount > 0
        ? `Make the storyboard again? ${keptCount === 1 ? '1 point you changed stays as it is' : `${keptCount} points you changed stay as they are`}. The others get a new choice.`
        : 'Make the storyboard again? Every point gets a new choice, also the ones you changed.';
      if (!confirm(msg)) return;
    }
    act(e.currentTarget, async () => {
      await sent(api('POST', `/api/content/${id}/storyboard`, { asks: sb.asks }));
      await refresh();
    }, 'Making the storyboard: the AI chooses, then the pages are captured one by one');
  };
  $('[data-approve]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
    const r = await api('POST', `/api/content/${id}/storyboard/approve`);
    if (r.error) { toast(r.tookBack ? `Nothing was started: ${r.error}. Approve again to try once more.` : r.error); await refresh(); return; }
    toast(r.waitingFor ? `Approved — it renders once ${r.waitingFor} is there` : 'Approved — rendering with it now');
    await refresh();
  }));
  body.querySelectorAll('[data-priv]').forEach((b) => {
    b.onclick = () => confirm('Did you open the page and look: no private person\'s name, email, phone number or face is readable?') && act(b, async () => {
      await api('POST', `/api/assets/${b.dataset.priv}/privacy-checked`);
      await mountAiEdit(body, d, refresh, stillShown);
    }, 'Marked as looked at');
  });
  const picker = (open) => async (b) => {
    const dp = await api('GET', `/api/content/${id}/presenter`);
    const scene = dp.scenes.find((s) => s.id === b.dataset.page || s.id === b.dataset.motion);
    if (scene) open(d.item, dp, scene, refresh);
  };
  body.querySelectorAll('[data-page]').forEach((b) => { b.onclick = () => act(b, () => picker(openPagePicker)(b)); });
  body.querySelectorAll('[data-motion]').forEach((b) => { b.onclick = () => act(b, () => picker(openMotionPicker)(b)); });
  const said = (r, what) => toast(r.rejoining ? `${what} — your takes are joined again in the new order, then it renders` : r.waitingFor ? `${what} — it renders once ${r.waitingFor} is there` : `${what} — rendering it now`);
  body.querySelectorAll('[data-layout]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      const r = await api('PUT', `/api/content/${id}/storyboard/${b.dataset.layout}/layout`, { layout: b.dataset.to });
      said(r, `Point ${r.changed.join(', ')}: ${b.textContent.toLowerCase()}`);
      await refresh();
    });
  });
  body.querySelectorAll('[data-split-order]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      const top = b.dataset.splitOrder === 'clipTop';
      said(await api('PUT', `/api/content/${id}/split-order`, { order: b.dataset.splitOrder }), top ? 'Half screen: the clip on top, you below' : 'Half screen: you on top, the clip below');
      await refresh();
    });
  });
  body.querySelectorAll('[data-look]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      said(await api('PUT', `/api/content/${id}/look`, { look: b.dataset.look }), LOOK_SAID[b.dataset.look] ?? 'Look changed');
      await refresh();
    });
  });
  body.querySelectorAll('[data-card-style]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      said(await api('PUT', `/api/content/${id}/card-style`, { cardStyle: b.dataset.cardStyle }), CARD_STYLE_SAID[b.dataset.cardStyle] ?? 'Card style changed');
      await refresh();
    });
  });
  body.querySelectorAll('[data-move]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      said(await api('POST', `/api/content/${id}/points/${b.dataset.move}/move`, { dir: b.dataset.dir }), 'Moved');
      await refresh();
    });
  });
  body.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = () => confirm('Take this point out of the script? Its words go too (you can add them back by editing the script).') && act(b, async () => {
      said(await api('DELETE', `/api/content/${id}/points/${b.dataset.remove}`), 'Taken out');
      await refresh();
    });
  });
  const sendChat = (b) => act(b, async () => {
    const box = $('[data-chat]');
    const text = box.value.trim();
    if (text.length < 3) throw new Error('Write what to change, e.g. "point 3 full screen"');
    await sent(api('POST', `/api/content/${id}/chat`, { text, asks: sb.asks }), text);
    box.value = '';
    await refresh();
  }, 'Changing it: the storyboard updates in a moment');
  $('[data-chat-send]').onclick = (e) => sendChat(e.currentTarget);
  // Enter sends, as in any chat box.
  $('[data-chat]').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && !$('[data-chat-send]').disabled) sendChat($('[data-chat-send]'));
  });
  $('[data-card]').onclick = (e) => act(e.currentTarget, () => openCard(id));
  $('[data-shots]').onclick = (e) => act(e.currentTarget, async () => {
    const { card } = await api('GET', `/api/content/${id}/recording-card`);
    openTeleprompter(d.version.package, { shots: card.shots });
  });
}
