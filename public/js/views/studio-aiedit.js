// Studio → AI Edit (the AI Edit plan's stages 1–3, before recording): the script's facts against the
// sources' own words, the Facebook cut, the storyboard — made by the AI (the free Gemini; Argon once
// his key lists it) or by the rules, each point changeable with the usual pickers — its approval
// after the captured pages' privacy look, and the recording card with the shot-by-shot teleprompter.
import { api, act, html, mount, toast, badge, fmtDate, modal } from '../lib.js';
import { openPagePicker } from './page-broll.js';
import { openMotionPicker } from './motion-card.js';
import { openTeleprompter } from './teleprompter.js';
import { mountTakes } from './studio-takes.js';

const KIND = { face: 'Your face', page: 'Real page', quote: 'Quote card', big: 'Big value', rules: 'Rules list', timeline: 'Timeline', access: 'Access map', end: 'Closing question', own: 'Your recording', stock: 'Stock clip', ai: 'AI clip' };
const SHOW = { half: 'half screen', full: 'full screen', face: 'your face' };
const PROOF = { quoted: ['pass', 'in the source'], partial: ['warn', 'not all in the source'], unchecked: ['manual', 'no saved source text'], nothing_to_check: ['', 'no figures or dates'] };

// Every word a card puts on screen, so nothing reaches the video unread.
const motionLine = (m) => [({
  big: () => `${m.kicker ? `${m.kicker} · ` : ''}Big: ${m.value}${m.sub ? ` — ${m.sub}` : ''}`,
  rules: () => `${m.title}: ${m.items.map((i) => `${i.missing ? '✗ ' : ''}${i.text}${i.tag ? ` [${i.tag}]` : ''}`).join(' · ')}`,
  timeline: () => `${m.events.map((e) => `${e.date} ${e.what}`).join(' → ')}${m.gap ? ` · bracket: ${m.gap.text}` : ''}`,
  access: () => `${m.title}: ${m.items.map((i) => `${i.hot ? '⚠ ' : ''}${i.label}`).join(' · ')}${m.warn ? ` · warning: ${m.warn.text}` : ''}`,
  end: () => `${m.question.replace(/\*/g, '')}${m.cta ? ` · ${m.cta}` : ''}`,
  quote: () => `"${m.text}"${m.who ? ` — ${m.who}` : ''}`,
})[m.type]?.() ?? m.type, m.chip ? `label: ${m.chip}` : null].filter(Boolean).join(' · ');

function factsHtml(sb) {
  const claim = (id) => sb.claims.find((c) => c.id === id);
  if (!sb.facts.claims.length) return html`<p class="small muted">No factual claims to check (advice only).</p>`;
  return html`<ul class="small">${sb.facts.claims.map((p) => {
    const [tone, label] = PROOF[p.status] ?? ['', p.status];
    return html`<li>${tone ? badge(tone, label) : html`<span class="badge">${label}</span>`} <strong>${p.claimId}</strong> ${claim(p.claimId)?.text ?? ''}
      ${p.missing.length && p.status === 'partial' ? html`<div class="help">Not in its source: ${p.missing.join(', ')} — check it, then fix the script or the source.</div>` : ''}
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

// Where a point plays, as buttons: your face always; half or full screen when it has a page or a card.
const LAYOUTS = [['face', 'Your face'], ['half', 'Half'], ['full', 'Full']];

/** A point's own buttons: where it plays, earlier / later, take it out (the hook stays first, a closing call to action last). */
function pointButtons(p, running, count, lastIsCta) {
  const now = p.kind === 'face' ? 'face' : p.show;
  const hasClip = p.kind !== 'face' && p.kind !== 'own';
  const fixedEnd = lastIsCta && p.n === count;
  return html`<div class="row small sb-buttons"><span class="muted">Show:</span>${LAYOUTS.map(([k, label]) => html`<button class="btn sm ${now === k ? '' : 'ghost'}" type="button" data-layout="${p.sceneId}" data-to="${k}" ${now === k || running || (k !== 'face' && !hasClip) ? 'disabled' : ''} title="${k !== 'face' && !hasClip ? 'Choose a page or a card for this point first' : ''}">${label}</button>`)}
    <span class="muted">·</span><button class="btn sm ghost" type="button" data-move="${p.sceneId}" data-dir="up" title="Earlier" ${running || p.n <= 2 || fixedEnd ? 'disabled' : ''}>↑</button><button class="btn sm ghost" type="button" data-move="${p.sceneId}" data-dir="down" title="Later" ${running || p.n === 1 || p.n === count || fixedEnd || (lastIsCta && p.n === count - 1) ? 'disabled' : ''}>↓</button><button class="btn sm ghost" type="button" data-remove="${p.sceneId}" title="Take this point out of the script" ${running || p.n === 1 || count <= 3 ? 'disabled' : ''}>Remove</button></div>`;
}

function pointHtml(p, running, count = 0, lastIsCta = false) {
  const sb = p.storyboard;
  return html`<div class="sb-point">
    <div class="row small"><strong>${p.n}</strong> <span class="badge">${p.role}</span> <span class="badge ${p.kind === 'face' ? '' : 'info'}">${KIND[p.kind] ?? p.kind}</span> <span class="muted">${SHOW[p.show]}</span>${sb ? html` <span class="muted">· ${sb.by === 'ai' ? 'AI' : 'rules'}${sb.changed ? ', changed by you' : ''}</span>` : ''}</div>
    <p class="small">${p.narration}</p>
    ${sb?.why ? html`<p class="help">${sb.why}</p>` : ''}
    ${sb?.notes?.length ? html`<ul class="small muted">${sb.notes.map((x) => html`<li>${x}</li>`)}</ul>` : ''}
    ${p.page ? html`<div class="sb-page"><a href="${p.page.url}" target="_blank" rel="noopener" title="Open the capture full size"><img src="${p.page.url}" alt="Captured page" loading="lazy"></a>
      <div class="small">${p.page.name} · captured ${fmtDate(p.page.capturedAt)}<br>Highlighted: ${p.page.marks.map((m) => `"${m}"`).join(', ')}${p.page.stamps.length ? html`<br>Stamp: ${p.page.stamps.map((s) => `"${s}"`).join(', ')}` : ''}${p.page.typing ? html`<br>Typed (re-created): "${p.page.typing}"` : ''}${p.page.click ? html`<br>Pressed: "${p.page.click}"` : ''}<br>
      ${p.page.privacyChecked ? badge('pass', 'privacy looked at') : html`<button class="btn sm" data-priv="${p.page.assetId}" type="button">I looked: no private person's details on it</button>`}</div></div>` : ''}
    ${p.motion ? html`<p class="small muted">${motionLine(p.motion)}</p>` : ''}
    ${p.kind === 'own' ? '' : html`<div class="row"><button class="btn sm ghost" data-page="${p.sceneId}" type="button" ${running ? 'disabled' : ''}>Real page…</button><button class="btn sm ghost" data-motion="${p.sceneId}" type="button" ${running ? 'disabled' : ''}>Motion card…</button></div>`}
    ${count ? pointButtons(p, running, count, lastIsCta) : ''}
  </div>`;
}

/** The quick look: a fast 540×960 preview of the current version (about a minute), then the full render as usual. */
async function mountPreview(el, id) {
  const { preview, job } = await api('GET', `/api/content/${id}/preview`);
  const making = Boolean(job && ['queued', 'running'].includes(job.status));
  mount(el, html`<p class="small muted">A fast, small version of the video as it is now (540×960, your own room instead of the studio background, no cover) to check the cuts, cards and captions in about a minute. It is never published; the full-quality render is the one you approve.</p>
    <div class="row"><button class="btn" data-preview-make type="button" ${making ? 'disabled' : ''}>${making ? 'Making the preview… (it carries on in the background)' : preview ? 'Make it again' : 'Make a quick preview'}</button>${preview ? html`<span class="muted small">made ${fmtDate(preview.madeAt)}${preview.renderSeconds ? ` in ${preview.renderSeconds} s` : ''}${preview.current ? '' : ' · for an earlier version of the script'}</span>` : ''}</div>
    ${job?.status === 'failed' ? html`<div class="alert danger small"><span>The preview failed: ${job.error}</span></div>` : ''}
    ${preview ? html`<video class="preview-play" controls preload="metadata" src="${preview.url}"></video>` : ''}`);
  el.querySelector('[data-preview-make]').onclick = (e) => act(e.target, async () => {
    await api('POST', `/api/content/${id}/preview`);
    await mountPreview(el, id);
  }, 'Making the preview: it shows here when it is ready');
  // While it is being made, look again every few seconds: the preview shows here by itself.
  if (making) setTimeout(() => { if (el.isConnected) mountPreview(el, id).catch(() => {}); }, 4000);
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
      ${card.shots.map((s) => html`<div class="sb-point"><div class="row small"><strong>Shot ${s.n}</strong> <span class="badge">${s.role}</span>${s.exact ? html` <span class="badge warn">★ exact</span>` : ''} <span class="muted">${[s.energy, s.pace, s.tone].filter(Boolean).join(' · ')} · ~${s.seconds} s${s.inFbCut ? '' : ' · not in the Facebook cut'}</span></div>
        <p>${s.cue.split(/(\*[^*]+\*)/).map((part) => (part.startsWith('*') && part.endsWith('*') && part.length > 2 ? html`<strong>${part.slice(1, -1)}</strong>` : part))}</p>
        ${s.exact && s.facts.length ? html`<p class="small">★ Say exactly: ${s.facts.join(', ')}</p>` : ''}
        ${s.quote ? html`<p class="help">Source (${s.quote.publisher}): "${s.quote.text}"</p>` : ''}
        ${s.unproven?.length ? html`<div class="alert warn small"><span>Not found in the source: ${s.unproven.join(', ')} — check it before you say it.</span></div>` : ''}
        <p class="small muted">Screen: ${s.screen}</p></div>`)}`.toString(), { wide: true, onClose: () => URL.revokeObjectURL(file) });
  });
}

/** The AI Edit tab for content detail `d`; `stillShown()` is false once he moved to another tab. */
export async function mountAiEdit(body, d, refresh, stillShown = () => true) {
  const id = d.item.id;
  const sb = await api('GET', `/api/content/${id}/storyboard`);
  if (!stillShown()) return;
  const running = Boolean(sb.job && ['queued', 'running'].includes(sb.job.status));
  const unchecked = sb.points.filter((p) => p.page && !p.page.privacyChecked);
  const chatRunning = Boolean(sb.chat && ['queued', 'running'].includes(sb.chat.status));
  mount(body, html`
    <h3>1 · Facts against the sources</h3>
    ${factsHtml(sb)}
    <h3>2 · Facebook cut (Reels ≤ 90 s)</h3>
    ${fbHtml(sb)}
    <h3>3 · Storyboard</h3>
    <p class="small muted">What the screen shows on each point while you speak — chosen before you record, so you know it on the day. The real page with the line highlighted when a source says it, a card for a date or a list, your face for the hook and your opinions. Nothing renders until you approve.</p>
    <div class="row small"><label class="field small"><span>AI for the storyboard</span><select name="aiEdit"><option value="free" ${sb.ai.mode === 'free' ? 'selected' : ''}>Free Gemini · ₹0 (Gemini 4 Argon once your key lists it)</option><option value="main" ${sb.ai.mode === 'main' ? 'selected' : ''}>Main AI from Setup (may cost money)</option></select></label>
      <span class="muted">${sb.ai.mode === 'main' ? 'the main AI of Setup (may cost money)' : !sb.ai.gemini ? 'no Gemini key in Setup → Secrets: the rules make it' : sb.ai.billed ? 'your Gemini key has billing on: the rules make it (₹0)' : 'free Gemini'}${sb.ai.lastModel ? ` · last time: ${sb.ai.lastModel}` : ''}</span></div>
    <div class="row">
      <button class="btn ${sb.storyboard ? '' : 'primary'}" data-make type="button" ${running ? 'disabled' : ''}>${running ? 'Making the storyboard… (pages are captured one by one)' : sb.storyboard ? 'Make it again' : 'Make the storyboard'}</button>
      ${sb.storyboard && !sb.storyboard.approvedAt ? html`<button class="btn primary" data-approve type="button" ${unchecked.length || running ? 'disabled' : ''}>Approve storyboard</button>` : ''}
      ${sb.storyboard?.approvedAt ? html`<span class="badge good">approved ${fmtDate(sb.storyboard.approvedAt)}</span>` : ''}
    </div>
    ${sb.storyboard ? html`<p class="small muted">Made ${fmtDate(sb.storyboard.madeAt)} by ${sb.storyboard.by === 'rules' ? 'the rules (the AI was not available)' : sb.storyboard.by.replace(/^ai:/, '')}. Making it again replaces every point's choice, also the ones you changed.</p>` : ''}
    ${sb.job?.status === 'failed' ? html`<div class="alert danger small"><span>The last storyboard failed: ${sb.job.error}</span></div>` : ''}
    ${unchecked.length ? html`<div class="alert warn small"><span>Look over ${unchecked.length === 1 ? 'the captured page' : `the ${unchecked.length} captured pages`} before approving: no private person's name, email, phone number or face may be readable (the app hides the ones it finds; it can miss some).</span></div>` : ''}
    ${sb.points.some((p) => p.kind === 'quote') ? html`<p class="small muted">Read each quote card too: it shows a source's words as they are (no private person's name, email or phone number may be in them).</p>` : ''}
    ${sb.points.map((p) => pointHtml(p, running, sb.points.length, sb.points.at(-1)?.role === 'cta'))}
    <div class="card"><h4>Change it in words</h4>
      <p class="small muted">"point 3 full screen", "point 2 pe sirf mera chehra", "point 4 dobara" work without any AI; anything else goes to the free Gemini. Only the storyboard changes, never what you say.</p>
      <div class="row"><input data-chat maxlength="400" placeholder="point 3 full screen" ${chatRunning ? 'disabled' : ''}><button class="btn" data-chat-send type="button" ${chatRunning || running ? 'disabled' : ''}>${chatRunning ? 'Changing…' : 'Change'}</button></div>
      ${sb.chat ? html`<p class="small"><span class="muted">"${sb.chat.text}" →</span> ${sb.chat.status === 'failed' ? html`<span class="bad">${sb.chat.error}</span>` : sb.chat.result ? `${sb.chat.result.reply}${sb.chat.result.errors?.length ? ` (${sb.chat.result.errors.join('; ')})` : ''}` : 'working…'}</p>` : ''}</div>
    <h3>4 · Recording</h3>
    <div class="row"><button class="btn" data-card type="button">Recording card</button><button class="btn" data-shots type="button" title="One line at a time at the top of the laptop screen, right under the phone">Teleprompter, shot by shot</button></div>
    <h3>5 · Takes</h3>
    <div data-takes><p class="small muted">Loading the takes…</p></div>
    <h3>6 · Quick look</h3>
    <div data-preview><p class="small muted">Loading…</p></div>`);
  mountPreview(body.querySelector('[data-preview]'), id).catch((err) => { if (stillShown()) mount(body.querySelector('[data-preview]'), html`<div class="alert danger small"><span>The preview could not be shown: ${err.message}</span></div>`); });
  mountTakes(body.querySelector('[data-takes]'), d, refresh).catch((err) => { if (stillShown()) mount(body.querySelector('[data-takes]'), html`<div class="alert danger small"><span>The takes could not be shown: ${err.message}</span></div>`); });

  const $ = (sel) => body.querySelector(sel);
  $('[name=aiEdit]').onchange = (e) => act(e.target, async () => {
    await api('PUT', '/api/settings', { aiEdit: { ai: e.target.value } });
    window.dispatchEvent(new Event('app:settings-changed'));
    await mountAiEdit(body, d, refresh, stillShown);
  }, 'Saved: the next storyboard uses it');
  $('[data-make]').onclick = (e) => {
    if (sb.storyboard && !confirm('Make the storyboard again? Every point gets a new choice, also the ones you changed.')) return;
    act(e.target, async () => {
      await api('POST', `/api/content/${id}/storyboard`);
      await refresh();
    }, 'Making the storyboard: the AI chooses, then the pages are captured one by one');
  };
  $('[data-approve]')?.addEventListener('click', (e) => act(e.target, async () => {
    const r = await api('POST', `/api/content/${id}/storyboard/approve`);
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
  const said = (r, what) => toast(r.rejoining ? `${what} — your takes are joined again in the new order, then it renders` : r.waitingFor ? `${what} — it renders once ${r.waitingFor} is there` : `${what} — rendering it now`);
  body.querySelectorAll('[data-layout]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      const r = await api('PUT', `/api/content/${id}/storyboard/${b.dataset.layout}/layout`, { layout: b.dataset.to });
      said(r, `Point ${r.changed.join(', ')}: ${b.textContent.toLowerCase()}`);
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
  body.querySelectorAll('[data-motion]').forEach((b) => { b.onclick = () => act(b, () => picker(openMotionPicker)(b)); });
  $('[data-chat-send]').onclick = (e) => act(e.target, async () => {
    const text = $('[data-chat]').value.trim();
    if (text.length < 3) throw new Error('Write what to change, e.g. "point 3 full screen"');
    await api('POST', `/api/content/${id}/chat`, { text });
    await refresh();
  }, 'Changing it: the storyboard updates in a moment');
  $('[data-card]').onclick = (e) => act(e.target, () => openCard(id));
  $('[data-shots]').onclick = (e) => act(e.target, async () => {
    const { card } = await api('GET', `/api/content/${id}/recording-card`);
    openTeleprompter(d.version.package, { shots: card.shots });
  });
}
