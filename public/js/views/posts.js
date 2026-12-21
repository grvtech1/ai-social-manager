// Posts: image posts (Instagram carousel / YouTube image post) about AI and tech news and practical AI use-cases. The app
// writes and draws them; he looks, edits, approves; Instagram can be published from here when it is ready, YouTube
// is posted by hand (YouTube has no API for image posts) and marked here.
import { api, act, html, raw, mount, toast, fmtDate, ago, modal, field, readForm, showError, scrollBehavior } from '../lib.js';
import { eventLines, messageLines, parseEvents, parseMessages } from './slide-lines.js';
import { dmCard, dmWhyOff, wireDmCards } from './dm-rule.js';
import { publishBadge, publishNotices, unconfirmedPlatforms } from './post-publish.js';

const KINDS = Object.freeze({
  news: { label: 'AI & Tech News', help: 'Fresh, trusted AI and tech news from your research, with sources' },
  daily: { label: 'AI Trick', help: 'Daily-life use-case with a copy-paste prompt' },
  work: { label: 'Office Hack', help: 'Workplace use-case with a copy-paste prompt' },
});
const STATE = Object.freeze({
  generating: ['Being made…', 'warn'], review: ['Needs your review', 'warn'], approved: ['Approved', 'good'],
  publishing: ['Publishing…', 'warn'], published: ['Posted', 'good'], rejected: ['Rejected', ''], failed: ['Failed', 'bad'],
});
// Only plain https links become clickable (a stored javascript: link would run on click).
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? u : null);
/** [badge text, tone] of a list row or a post: a missing or unconfirmed platform (post-publish.js) before the state's own word. */
export const stateLabel = (p) => publishBadge(p) ?? STATE[p.state] ?? [p.state, ''];
const stateBadge = (p) => { const [text, tone] = stateLabel(p); return html`<span class="badge ${tone}">${text}</span>`; };
const kindBadge = (k) => html`<span class="badge">${KINDS[k]?.label ?? k}</span>`;
// The look a post is made in (src/imageposts/templates); classic posts carry no badge.
const TEMPLATE_NAMES = Object.freeze({ newsroom: 'Newsroom', breaking: 'Breaking News', chat: 'Chat Screenshot', quiz: 'Quiz', mistake: 'Mistake vs right', top3: 'Top 3 Countdown', classic: 'Classic' });
const templateBadge = (t) => (t && t !== 'classic' ? html`<span class="badge info">${TEMPLATE_NAMES[t] ?? t}</span>` : '');
const templated = (p) => Boolean(p.template && p.template !== 'classic');

/** The template cards of the New post form: Auto first, then each template with a picture of its cover. R4-W1: texts are simple English. */
function templatePicker(options) {
  const chosen = options.template ?? 'auto';
  return html`
    <fieldset class="tpl-picker"><legend>Template (the look of the post)</legend>
      <label class="tpl-card"><input type="radio" name="template" value="auto" ${chosen === 'auto' ? 'checked' : ''}>
        <span class="tpl-auto" aria-hidden="true">Auto</span><strong>Auto</strong><span class="help">The best template for each post, so every post looks different</span></label>
      ${(options.templates ?? []).map((t) => html`
        <label class="tpl-card" data-kinds="${t.kinds.join(' ')}"><input type="radio" name="template" value="${t.id}" ${chosen === t.id ? 'checked' : ''}>
          <img src="${t.preview}" alt="${t.name}: cover" loading="lazy" width="216" height="270"><strong>${t.name}</strong><span class="help">${t.help}</span></label>`)}
    </fieldset>`;
}

let timer = null;
const stopPolling = () => {
  clearTimeout(timer);
  timer = null;
};

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const okCopy = document.execCommand('copy');
    ta.remove();
    return okCopy;
  }
}

function newPostForm(options) {
  const news = options.news;
  return html`
    <div class="card">
      <h2>New post</h2>
      <p class="small muted">The app writes the slides and caption in Hinglish and draws them (about a minute). Nothing is posted until you approve it.</p>
      <div class="post-kinds">
        ${Object.entries(KINDS).map(([k, v]) => html`
          <label class="check post-kind"><input type="radio" name="kind" value="${k}" ${k === (news.length ? 'news' : 'work') ? 'checked' : ''}> <span><strong>${v.label}</strong><span class="help">${v.help}</span></span></label>`)}
      </div>
      <div data-kind-panel="news">
        ${news.length
          ? field({ label: 'News topic', name: 'topicId', type: 'select', value: '', options: [{ value: '', label: 'Best one right now (automatic)' }, ...news.map((n) => ({ value: n.topicId, label: `${n.trending ? '🔥 ' : ''}${n.title} · ${n.publisher ?? ''}` }))] })
          : html`<div class="alert warn"><span>No fresh, trusted AI or tech news right now. Make an AI Trick or Office Hack post, or run Research again later.</span></div>`}
      </div>
      <div data-kind-panel="daily" hidden>${field({ label: 'Theme', name: 'themeDaily', type: 'select', value: options.themes.daily.next, options: options.themes.daily.all })}</div>
      <div data-kind-panel="work" hidden>${field({ label: 'Theme', name: 'themeWork', type: 'select', value: options.themes.work.next, options: options.themes.work.all })}</div>
      ${templatePicker(options)}
      ${field({ label: 'Note for the AI (optional)', name: 'instructions', value: '', help: 'E.g. "students ke liye" or "ChatGPT ka example do"' })}
      <button class="btn primary" type="button" data-make>Make post</button>
    </div>`;
}

function dailyForm(daily, creator, options) {
  const perDay = [0, 1, 2, 3].map((n) => ({ value: String(n), label: n ? `${n} per day` : 'Off' }));
  const ai = [{ value: 'free', label: 'Free AI only (Gemini) · ₹0' }, { value: 'main', label: 'Main AI from Setup (may cost money)' }];
  const templates = [{ value: 'auto', label: 'Auto (a different look for each post)' }, ...(options.templates ?? []).map((t) => ({ value: t.id, label: t.name }))];
  return html`
    <details class="card">
      <summary><strong>Post settings</strong> <span class="small muted">· daily drafts ${daily.perDay ? `${daily.perDay} per day` : 'off'} · written by ${daily.ai === 'main' ? 'the main AI' : 'the free AI'} · template ${TEMPLATE_NAMES[options.template] ?? 'Auto'} · your photo ${creator?.set ? (creator.onCover ? 'on covers' : 'in headers only') : 'not chosen'}</span></summary>
      <form class="daily-form">
        ${field({ label: 'Drafts made every morning', name: 'perDay', type: 'select', value: String(daily.perDay), options: perDay, help: `Nothing is ever posted by itself. No new draft while ${daily.maxWaiting} already wait.` })}
        ${field({ label: 'Posts are written by', name: 'ai', type: 'select', value: daily.ai, options: ai, help: 'Daily drafts run only with a free AI.' })}
        ${field({ label: 'Template for new posts and daily drafts', name: 'template', type: 'select', value: options.template ?? 'auto', options: templates, help: 'A template that does not suit a draft (Newsroom and Breaking News are only for news) falls back to Auto.' })}
        ${field({ label: 'Show "AI ki madad se banaya" (and "AI photo") on the slides', name: 'aiNote', type: 'checkbox', value: daily.aiNote })} // hinglish-ok: the on-slide disclosure text (post content)
        ${creator?.set ? html`
          <div class="row creator-row"><img class="creator-thumb" src="${creator.photo}" alt="Your photo for posts">
            ${field({ label: 'Show my photo big on covers (it is always small in the slide header)', name: 'onCover', type: 'checkbox', value: creator.onCover })}</div>` : html`
          <p class="small muted">Your photo for posts is not chosen yet: a real cut-out of you makes covers look like a creator's, not a template.</p>`}
        <button class="btn" type="submit">Save</button>
      </form>
    </details>`;
}

const CHEVRON = { prev: raw('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>'), next: raw('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>') };

/**
 * Every slide of a post in one swipeable frame, like Instagram: swipe, arrows, dots and "3/8" (left out when the
 * slides draw their own n/total, as template slides do).
 */
function carousel(images, { big = false, title = '', count = true } = {}) {
  const n = images.length;
  return html`
    <div class="ig-carousel${big ? ' ig-big' : ''}" data-carousel>
      <div class="ig-track" tabindex="0" aria-label="${title ? `${title}: ` : ''}${n} slides, use the arrow keys">
        ${images.map((src, i) => html`<img src="${src}" alt="Slide ${i + 1} of ${n}" loading="${i === 0 ? 'eager' : 'lazy'}" draggable="false">`)}
      </div>
      ${n > 1 ? html`
        <button class="ig-nav prev" type="button" data-dir="-1" aria-label="Previous slide" hidden>${CHEVRON.prev}</button>
        <button class="ig-nav next" type="button" data-dir="1" aria-label="Next slide">${CHEVRON.next}</button>
        ${count ? html`<span class="ig-count">1/${n}</span>` : ''}
        <div class="ig-dots">${images.map((_, i) => html`<span class="${i === 0 ? 'on' : ''}"></span>`)}</div>` : ''}
    </div>`;
}

/** Make every carousel in `root` move: arrows, keys, and the counter/dots following a swipe. */
function wireCarousels(root, onChange = () => {}) {
  root.querySelectorAll('[data-carousel]').forEach((box) => {
    const track = box.querySelector('.ig-track');
    const slides = track.querySelectorAll('img');
    const prev = box.querySelector('.ig-nav.prev');
    const next = box.querySelector('.ig-nav.next');
    const count = box.querySelector('.ig-count');
    const dots = box.querySelectorAll('.ig-dots span');
    let shown = 0;
    const go = (i) => track.scrollTo({ left: Math.max(0, Math.min(slides.length - 1, i)) * track.clientWidth, behavior: scrollBehavior() });
    const update = () => {
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      if (i === shown) return;
      shown = i;
      if (count) count.textContent = `${i + 1}/${slides.length}`;
      dots.forEach((d, j) => d.classList.toggle('on', j === i));
      if (prev) prev.hidden = i === 0;
      if (next) next.hidden = i === slides.length - 1;
      onChange(i);
    };
    track.addEventListener('scroll', () => window.requestAnimationFrame(update), { passive: true });
    [prev, next].forEach((b) => b?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      go(shown + Number(b.dataset.dir));
    }));
    track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        go(shown + (e.key === 'ArrowRight' ? 1 : -1));
      }
    });
    box.goTo = go;
  });
}

function listView(posts) {
  if (!posts.length) return html`<div class="empty">No posts yet. Make your first one above.</div>`;
  return html`<div class="post-grid">${posts.map((p) => html`
    <div class="post-card">
      ${p.slideImages?.length ? carousel(p.slideImages, { title: p.title, count: !templated(p) }) : html`<a href="#/posts/${p.id}"><div class="post-thumb-empty">${p.state === 'generating' ? 'Making…' : 'No slides'}</div></a>`}
      <a class="post-card-link small" href="#/posts/${p.id}"><strong>${p.title}</strong></a>
      <div class="row small">${kindBadge(p.kind)} ${templateBadge(p.template)} ${stateBadge(p)}${p.origin === 'auto' ? html` <span class="muted">daily draft</span>` : ''}${p.slides ? html` <span class="muted">${p.slides} slides</span>` : ''}</div>
      <div class="help">${ago(p.createdAt)} · <a href="#/posts/${p.id}">Open</a></div>
    </div>`)}</div>`;
}

const LABELS = Object.freeze({
  badge: 'Badge', hook: 'Hook (*star* the key word)', sub: 'Sub line', heading: 'Heading', body: 'Text', items: 'Items (one per line)', steps: 'Steps (one per line)',
  label: 'Label', prompt: 'Prompt', note: 'Note', value: 'Number', headline: 'Headline', beforeLabel: 'Before label', before: 'Before', afterLabel: 'After label', after: 'After',
  caption: 'Caption', credit: 'Photo credit (shown on the picture)',
  // template slides
  options: 'Answers to guess (one per line: A, B…)', statement: 'Statement (*star* the key word)', quote: 'What was said or claimed', truthLabel: 'Truth label (SACH)', truth: 'The truth (*star* the key part)',
  word: 'Answer word', kicker: 'Best for', name: 'Name', tag: 'Price / plan', why: 'Why (*star* the key part)', text: 'Reply (*star* each marked part)', points: 'Points (one per line)',
  teaser: 'Swipe line at the bottom ("Ye kaise?")',
});
const TEXTAREAS = new Set(['body', 'prompt', 'items', 'steps', 'before', 'after', 'options', 'quote', 'truth', 'statement', 'why', 'text', 'points']);
const SLIDE_NAMES = Object.freeze({ shot: 'your screenshot / photo', timeline: 'timeline', quote: 'kya hua + sach', lesson: 'sabak', chat: 'chat', answer: 'jawab', example: 'galti / sahi reply', rank: 'rank' });
const lines = (v) => (Array.isArray(v) ? v.join('\n') : v ?? '');
const isText = (v) => typeof v === 'string' || v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

/** The editable lines of one slide: its text fields, plus the parts of template slides that are not plain text. */
function slideFields(s, i) {
  const out = Object.keys(LABELS).filter((k) => k in s && isText(s[k])).map((k) => field({ label: LABELS[k], name: `${i}.${k}`, value: lines(s[k]), type: TEXTAREAS.has(k) ? 'textarea' : 'text' }));
  if (s.type === 'quote') out.push(field({ label: 'When / where', name: `${i}.context`, value: s.context ?? '' }));
  if (s.type === 'cover' && s.context) {
    for (const [k, lab] of [['from', 'Who sent it'], ['role', 'Role (Client, Boss…)'], ['subject', 'Subject'], ['text', 'Their message'], ['label', 'Label (URGENT)']]) {
      if (s.context.type === 'chat' && ['role', 'subject', 'label'].includes(k)) continue;
      out.push(field({ label: `Message on the cover · ${lab}`, name: `${i}.context.${k}`, value: s.context[k] ?? '', type: k === 'text' ? 'textarea' : 'text' }));
    }
  }
  if (s.type === 'cover' && s.photo) out.push(field({ label: 'Cover photo credit', name: `${i}.photo.credit`, value: s.photo.credit }));
  if (s.type === 'cover' && s.person) out.push(field({ label: 'Person photo credit', name: `${i}.person.credit`, value: s.person.credit }));
  if (s.type === 'chat') {
    out.push(field({ label: 'Messages (one per line: in | text | time — or out | … for yours)', name: `${i}.messageLines`, type: 'textarea', value: messageLines(s.messages) }));
    if (s.stamp) {
      out.push(field({ label: 'Stamp', name: `${i}.stamp.text`, value: s.stamp.text }));
      out.push(field({ label: 'Stamp colour', name: `${i}.stamp.tone`, type: 'select', value: s.stamp.tone, options: [{ value: 'bad', label: 'Red (galat)' }, { value: 'good', label: 'Green (sahi)' }] }));
    }
  }
  if (s.type === 'timeline') out.push(field({ label: 'Events (one per line: WHEN | text; start the turning point with !)', name: `${i}.eventLines`, type: 'textarea', value: eventLines(s.events) }));
  if (s.type === 'lesson') out.push(field({ label: 'Items show as', name: `${i}.tone`, type: 'select', value: s.tone ?? 'dont', options: [{ value: 'dont', label: 'Don\'t do (red cross)' }, { value: 'do', label: 'Do (green tick)' }, { value: 'info', label: 'Jaankari (tick)' }] }));
  if (s.type === 'answer') out.push(field({ label: 'Right answer', name: `${i}.answer`, type: 'select', value: s.answer, options: ['A', 'B', 'C', 'D'] }));
  if (s.type === 'shot') out.push(field({ label: 'Remove this slide', name: `${i}.remove`, type: 'checkbox', value: false }));
  return out;
}

function slideEditor(d) {
  return html`<form class="slide-edit">
    <p class="small muted">Put *stars* around 1–2 key words in a text: they get a yellow highlighter on the slide.</p>
    ${d.spec.slides.map((s, i) => html`
    <fieldset><legend>Slide ${i + 1} · ${SLIDE_NAMES[s.type] ?? s.type}</legend>${slideFields(s, i)}</fieldset>`)}
    <button class="btn primary" type="submit">Save and draw again</button></form>`;
}

function readSlides(form, d) {
  const values = readForm(form);                    // names "0.hook" come back nested: { 0: { hook } }
  const clean = (v) => String(v ?? '').trim() || null;
  return d.spec.slides.map((s, i) => ({ s, i })).filter(({ i }) => values[String(i)]?.remove !== true).map(({ s, i }) => {
    const v = values[String(i)] ?? {};
    const next = { ...s };
    for (const k of Object.keys(s)) {
      const val = v[k];
      if (val === undefined || (val !== null && typeof val === 'object') || !isText(s[k])) continue;
      next[k] = Array.isArray(s[k]) ? String(val).split('\n').map((x) => x.trim()).filter(Boolean) : clean(val);
    }
    if (s.type === 'quote' && typeof v.context === 'string') next.context = clean(v.context);
    if (s.context && typeof s.context === 'object' && v.context && typeof v.context === 'object') {
      next.context = { ...s.context, ...Object.fromEntries(Object.entries(v.context).map(([k, x]) => [k, clean(x)])) };
    }
    if (s.photo && v.photo) next.photo = { ...s.photo, credit: clean(v.photo.credit) };
    if (s.person && v.person) next.person = { ...s.person, credit: clean(v.person.credit) };
    if (s.stamp && v.stamp) next.stamp = { text: clean(v.stamp.text), tone: v.stamp.tone === 'good' ? 'good' : 'bad' };
    if (s.type === 'chat' && typeof v.messageLines === 'string') next.messages = parseMessages(v.messageLines);
    if (s.type === 'timeline' && typeof v.eventLines === 'string') next.events = parseEvents(v.eventLines);
    return next;
  });
}

/**
 * Add a real picture as a slide: his screenshot (upload, his "no personal details" tick) or a real photo (upload with
 * its credit line, which the slide shows, and his "I may use it" tick); then the slide is drawn again.
 */
function shotForm(d) {
  const after = d.spec.slides.slice(0, -1).map((s, i) => ({ value: String(i), label: `After slide ${i + 1}${i === 0 ? ' (cover)' : ''}` }));
  const headingHelp = 'E.g. "Mere account mein aisa dikh raha hai" or "KYA HUA"'; // hinglish-ok: example heading in user's own content style (screenshot slide)
  return html`
    <details class="card">
      <summary><strong>Add a real screenshot or photo</strong> <span class="small muted">· proof people trust: the real app screen, or a real news photo with its credit</span></summary>
      <form class="shot-form">
        <div class="row">
          <label class="check"><input type="radio" name="pic" value="screenshot" checked> Screenshot (phone or laptop screen)</label>
          <label class="check"><input type="radio" name="pic" value="photo"> Real photo (news, product) with credit</label>
        </div>
        <label class="field"><span>Picture (PNG or JPG)</span><input type="file" name="file" accept="image/png,image/jpeg" required></label>
        ${field({ label: 'Heading (optional)', name: 'heading', value: '', help: headingHelp })}
        ${field({ label: 'Caption under it (optional)', name: 'caption', value: '', attrs: `maxlength="${templated(d) ? 200 : 120}"`, help: `At most ${templated(d) ? 200 : 120} characters; *star* a key word.` })}
        ${field({ label: 'Where', name: 'after', type: 'select', value: String(Math.min(1, after.length - 1)), options: after })}
        <div data-pic="screenshot">${field({ label: 'I checked: no email, phone number, name, chat or other personal detail shows in it', name: 'checked', type: 'checkbox', value: false })}</div>
        <div data-pic="photo" hidden>
          ${field({ label: 'Credit line (shown on the photo)', name: 'credit', value: '', attrs: 'maxlength="90"', help: 'Who took it and the licence, e.g. "Photo: Steve Jurvetson, CC BY 2.0" (Wikimedia shows both on the photo\'s page)' })}
          ${field({ label: 'Where the photo comes from', name: 'usage', type: 'select', value: 'cc', options: [{ value: 'cc', label: 'Free licence (Wikimedia, Creative Commons)' }, { value: 'licensed', label: 'Free stock (Unsplash, Pexels) or bought' }, { value: 'owned', label: 'My own photo' }] })}
          ${field({ label: 'I may use this photo and the credit is right; no private person\'s details show in it. No Getty, Reuters or AP photos.', name: 'rights', type: 'checkbox', value: false })}
        </div>
        <button class="btn primary" type="submit">Add the slide</button>
      </form>
    </details>`;
}

/** The value check: what the post delivers and how to fix a miss (server: src/imageposts/value-check.js). */
function valueCard(d) {
  const v = d.value;
  if (!v?.items?.length) return '';
  const misses = v.items.filter((i) => !i.ok).length;
  return html`
    <details class="card value-card"${misses ? raw(' open') : ''}>
      <summary><strong>Layout checks: ${v.passed}/${v.total}</strong> <span class="small muted">· slide order, slide types and sources follow the guide rules</span></summary>
      <ul class="value-list">${v.items.map((i) => html`
        <li class="${i.ok ? 'ok' : i.critical ? 'miss critical' : 'miss'}">
          <span class="value-mark" aria-hidden="true">${i.ok ? '✓' : '!'}</span>
          <span><span class="value-label">${i.label}</span>${i.ok ? '' : html`<span class="small muted value-fix">${i.fix}</span>`}</span>
        </li>`)}
      </ul>
    </details>`;
}

/** A hook with its *starred* part highlighted, as the cover shows it. */
const hookHtml = (h) => html`${String(h ?? '').split(/(\*[^*]+\*)/).filter(Boolean).map((part) => (/^\*[^*]+\*$/.test(part) ? html`<mark>${part.slice(1, -1)}</mark>` : part))}`;

/** The AI's other hooks for the cover: one press puts it on the cover and the slides are drawn again. */
function hooksCard(d) {
  const options = d.spec?.hookOptions ?? [];
  if (d.importStatus || !options.length || !['review', 'approved'].includes(d.state) || d.job) return '';
  return html`
    <div class="card hooks-card">
      <h3>More hooks <span class="small muted">· Other AI-written covers; click to regenerate</span></h3>
      <p class="small">Current cover: <strong class="hook-now">${hookHtml(d.spec.slides[0]?.hook)}</strong></p>
      <ul class="hook-list">${options.map((h, i) => html`<li><span class="hook-text">${hookHtml(h)}</span><button class="btn sm" type="button" data-hook="${i}">Use this</button></li>`)}</ul>
    </div>`;
}

/** Real photos from Wikimedia Commons (free licences only): on the cover (looks that show one) or as a slide. */
function photoCard(d) {
  const query = d.spec.photoQuery ?? (d.kind === 'news' ? d.title : '');
  return html`
    <details class="card photo-finder"${d.kind === 'news' && d.coverPhoto && !d.spec.slides[0]?.photo ? raw(' open') : ''}>
      <summary><strong>Asli photo dhoondo</strong> <span class="small muted">· free-licence photos (Wikimedia Commons), credit apne aap lagta hai</span></summary>
      <form class="row photo-search">
        ${field({ label: 'Photo mein kya dikhe? (more available in English)', name: 'q', value: query, help: 'Jaise "Tesla Roadster", "Sam Altman", "Gemini app"' })}
        <button class="btn" type="submit">Dhoondo</button>
      </form>
      <div class="photo-results" aria-live="polite"></div>
      <p class="small muted">Only CC0, public domain, CC BY and CC BY-SA photos are returned; photographer name and licence are printed on the photo. Do not use a private person's photo.</p>
    </details>`;
}

function photoResults(d, data) {
  if (!data.results.length) return html`<div class="empty">No free photos found for "${data.query}". Try other words: a product, company or person name (English mein).</div>`;
  return html`<div class="photo-grid">${data.results.map((p, i) => html`
    <figure class="photo-cell">
      ${p.thumb ? html`<img src="${p.thumb}" alt="${p.description || p.title}" loading="lazy">` : html`<div class="photo-missing small muted">Preview not available</div>`}
      <figcaption class="small">
        <span class="photo-credit">${p.credit}</span>
        ${p.restrictions ? html`<span class="small muted">Dhyaan: ${p.restrictions}</span>` : ''}
        <span class="row photo-actions">
          ${d.coverPhoto ? html`<button class="btn sm primary" type="button" data-photo="${i}" data-use="cover">Cover par</button>` : ''}
          <button class="btn sm" type="button" data-photo="${i}" data-use="slide">Nayi slide</button>
          ${safeUrl(p.page) ? html`<a class="small" href="${p.page}" target="_blank" rel="noopener noreferrer">Source</a>` : ''}
        </span>
      </figcaption>
    </figure>`)}</div>`;
}

const APPROVE_BLOCKED = 'The checks of this imported design are not finished or have failed. Run the checks again.';
const IMPORT_WHY = "Imported designs can't be edited here. Copy it to a template to change it.";
const IMPORT_LABEL = { verified: 'Imported design · read-only', legacy_unverified: 'Imported design · not verified' };

/** An imported design (his own finished pictures): what it is, why nothing can be edited, and the two things that can be done. */
function importCard(d) {
  if (!d.importStatus) return '';
  const failed = d.importChecks === 'failed';
  const label = d.importStatus === 'saved_unchecked' ? `Imported design · checks ${failed ? 'failed' : 'pending'}` : IMPORT_LABEL[d.importStatus] ?? IMPORT_LABEL.verified;
  const note = d.importStatus === 'saved_unchecked'
    ? (failed ? 'The check found a picture that is missing or changed. Fix the files, then run the checks again.' : 'The app has not finished checking the saved pictures.')
    : d.importStatus === 'legacy_unverified' ? 'This design was filed before the app kept proof of its pictures.' : '';
  const problems = failed && d.importStatus === 'saved_unchecked' ? (d.generation?.import?.problems ?? []).map(String) : [];
  return html`
    <div class="card import-card">
      <h3>${label}</h3>
      ${note ? html`<p class="small">${note}</p>` : ''}
      ${problems.length ? html`<ul class="small">${problems.slice(0, 5).map((p) => html`<li>${p}</li>`)}${problems.length > 5 ? html`<li>and ${problems.length - 5} more</li>` : ''}</ul>` : ''}
      <p class="small muted" id="import-why">${IMPORT_WHY}</p>
      <div class="row">
        <button class="btn" type="button" data-copy-template>Copy to template</button>
        ${d.importStatus === 'saved_unchecked' ? html`<button class="btn ghost" type="button" data-run-checks ${d.checking ? 'disabled' : ''}>${d.checking ? 'Checking now' : 'Run checks again'}</button>` : ''}
      </div>
      <p class="small muted">Copy to template makes a new post you can edit. This design stays as it is.</p>
    </div>`;
}

export function detailView(d) {
  const editable = ['review', 'approved'].includes(d.state) && !d.importStatus;
  const issues = d.renderIssues ?? [];
  const igMissing = d.instagram?.missing ?? [];
  const fbMissing = d.facebook?.missing ?? [];
  const publishing = (type) => d.job?.type === type;
  return html`
    <div class="card">
      <div class="spread"><h2>${d.title}</h2><a class="btn ghost sm" href="#/posts">All posts</a></div>
      <div class="row small">${kindBadge(d.kind)} ${templateBadge(d.template)} ${stateBadge(d)} <span class="muted">${fmtDate(d.createdAt)}${d.origin === 'auto' ? ' · daily draft' : ''}${d.generation?.model ? ` · written by ${d.generation.model}` : d.generation?.method === 'template' ? ' · from the news template (no AI)' : ''}</span></div>
      ${d.state === 'generating' && d.job ? html`<div class="alert info"><span>Writing and drawing the slides… this page refreshes by itself (about a minute).</span></div>` : ''}
      ${d.state === 'generating' && !d.job ? html`<div class="alert warn"><span>This post was interrupted before it finished.</span><button class="btn sm" type="button" data-rewrite>Try again</button></div>` : ''}
      ${d.state === 'failed' ? html`<div class="alert danger"><span>${d.lastError ?? 'Failed'}</span><button class="btn sm" type="button" data-rewrite>Try again</button></div>` : ''}
      ${publishNotices(d)}
      ${issues.length ? html`<div class="alert warn"><span>Some text was shrunk to fit; check: ${issues.join(' · ')}</span></div>` : ''}
      ${d.slideFiles.length ? html`
        ${carousel(d.slideFiles.map((s) => s.png), { big: true, title: d.title, count: !templated(d) })}
        <div class="slide-grid thumbs">${d.slideFiles.map((s, i) => html`
          <figure class="slide-cell${i === 0 ? ' on' : ''}" data-thumb="${i}">
            <img src="${s.jpg}" alt="Show slide ${s.n}" loading="lazy">
            <figcaption class="small"><span>${s.n}</span> <a href="${s.jpg}" download="slide-${String(s.n).padStart(2, '0')}.jpg">Download</a></figcaption>
          </figure>`)}</div>` : ''}
    </div>

    ${importCard(d)}
    ${d.spec ? valueCard(d) : ''}
    ${hooksCard(d)}

    ${d.spec ? html`
      <div class="card">
        <h3>Caption</h3>
        <form class="caption-form">
          ${field({ label: 'Caption', name: 'caption', type: 'textarea', value: d.spec.caption })}
          ${field({ label: 'Hashtags (space separated, up to 5)', name: 'hashtags', value: (d.spec.hashtags ?? []).join(' ') })}
          <div class="row">
            ${editable ? html`<button class="btn" type="submit">Save caption</button>` : ''}
            <button class="btn ghost" type="button" data-copy>Copy caption + hashtags</button>
          </div>
        </form>
        ${d.evidence.length ? html`<h3>Sources (check the facts)</h3><ul class="small">${d.evidence.map((e) => html`<li>${safeUrl(e.url) ? html`<a href="${e.url}" target="_blank" rel="noopener noreferrer">${e.title}</a>` : e.title} · ${e.publisher}${e.publishedAt ? ` · ${fmtDate(e.publishedAt, false)}` : ''}</li>`)}</ul>` : ''}
      </div>` : ''}

    ${d.state === 'review' ? html`
      <div class="card">
        <h3>Your review</h3>
        <p class="small">Read every slide: facts, Hinglish, spelling, the prompt. Approving locks these exact pictures and caption.</p>
        <div class="row">
          ${d.importStatus === 'saved_unchecked' ? html`<button class="btn primary" type="button" data-approve-off disabled aria-describedby="approve-why">Approve</button>` : html`<button class="btn primary" type="button" data-approve>Approve</button>`}
          ${d.importStatus ? html`<button class="btn" type="button" data-edit-off disabled aria-describedby="import-why">Edit slide text</button>` : html`<button class="btn" type="button" data-edit>Edit slide text</button>`}
          ${d.importStatus ? html`<button class="btn" type="button" data-rewrite-off disabled aria-describedby="import-why">Ask the AI to rewrite</button>` : html`<button class="btn" type="button" data-rewrite>Ask the AI to rewrite</button>`}
          <button class="btn ghost" type="button" data-reject>Reject</button>
        </div>
        ${d.importStatus === 'saved_unchecked' ? html`<p class="small muted" id="approve-why">${APPROVE_BLOCKED}</p>` : ''}
      </div>` : ''}

    ${editable && d.spec && !d.job ? photoCard(d) : ''}
    ${editable && d.spec && !d.job ? shotForm(d) : ''}

    ${['approved', 'publishing', 'published'].includes(d.state) ? html`
      ${/* Combined "Publish everywhere" card: shown when both IG and FB are ready and neither has been posted yet */
        (!d.igPostedAt && !d.fbPostedAt && d.instagram?.ready && d.facebook?.ready) ? html`
      <div class="card">
        <h3>Publish everywhere</h3>
        <p class="small muted">Post to all 3 platforms: Instagram and Facebook through the app now, YouTube by hand (see below).</p>
        <div class="row">
          <button class="btn primary" type="button" data-publish-all ${d.job ? 'disabled' : ''}>
            ${(publishing('imagepost.publish') || publishing('imagepost.publish_facebook')) ? 'Publishing…' : 'Publish to Instagram and Facebook'}
          </button>
        </div>
        <p class="small muted"><strong>YouTube</strong> — YouTube has no API for image posts. Post it by hand: <a href="https://studio.youtube.com" target="_blank" rel="noopener noreferrer">YouTube Studio</a> → <strong>Create post</strong> → add the slides → paste the caption → Post. Then mark it here.</p>
      </div>` : ''}
      <div class="card">
        <h3>Instagram</h3>
        ${(d.state === 'publishing' || (d.igState?.published && !d.igPostedAt && !d.igUrl)) && !d.job && !unconfirmedPlatforms(d).length ? html`<div class="alert warn"><span>Publishing stopped midway. Open Instagram (or your Facebook Page) first: if the post is there, paste its link below and mark it posted. If not, press Publish again: it carries on where it stopped and never posts twice.</span></div>` : ''}
        ${d.igPostedAt || d.igUrl ? html`<div class="alert good"><span>Posted${safeUrl(d.igUrl) ? html`: <a href="${d.igUrl}" target="_blank" rel="noopener noreferrer">${d.igUrl}</a>` : ''}</span></div>` : html`
          ${d.instagram.ready ? html`<button class="btn ${!d.igPostedAt && !d.fbPostedAt && d.facebook?.ready ? 'ghost' : 'primary'} sm" type="button" data-publish ${d.job ? 'disabled' : ''}>${publishing('imagepost.publish') ? 'Publishing…' : 'Publish carousel to Instagram'}</button>
            ${d.instagram.via === 'quick' ? html`<p class="small muted">Instagram fetches the ${d.slideFiles.length} approved pictures through a free temporary Cloudflare link that the app opens for this post and closes right after (about 20–40 s extra).</p>` : ''}` : html`
            <p class="small"><strong>Post it from your phone:</strong> download the slides (or open this page on your phone and save them), Instagram app → + → Post → select the slides in order 1 → ${d.slideFiles.length} → paste the caption → Share. Then mark it here.</p>
            <details class="small"><summary>Publish from the app instead (needs)</summary><ul>${igMissing.map((m) => html`<li>${m}</li>`)}</ul></details>`}
          <form class="row posted-form" data-platform="instagram">${field({ label: 'Instagram link (optional)', name: 'url', value: '' })}<button class="btn" type="submit">Mark posted on Instagram</button></form>`}
      </div>
      <div class="card">
        <h3>Facebook Page</h3>
        ${d.fbPostedAt || d.fbUrl ? html`<div class="alert good"><span>Posted on Facebook${safeUrl(d.fbUrl) ? html`: <a href="${d.fbUrl}" target="_blank" rel="noopener noreferrer">${d.fbUrl}</a>` : ''}</span></div>` : html`
          ${d.facebook?.ready ? html`<button class="btn ${!d.igPostedAt && !d.fbPostedAt && d.instagram?.ready ? 'ghost' : 'primary'} sm" type="button" data-publish-fb ${d.job ? 'disabled' : ''}>${publishing('imagepost.publish_facebook') ? 'Publishing…' : `Publish to Facebook${d.facebook.page ? ` (${d.facebook.page})` : ''}`}</button>
            <p class="small muted">One post on your Page with all ${d.slideFiles.length} pictures in order and this caption. The pictures go up as files: no link or tunnel is needed.</p>
            ${d.facebookSendAgain ? html`<button class="btn sm" type="button" data-send-fb-again>Send to Facebook again</button>` : ''}
            ${d.fbState?.sent && !d.fbState?.published && !unconfirmedPlatforms(d).includes('facebook') ? html`<div class="alert warn"><span>The post request already went to Facebook once. The app looks for that post on your Page first. It sends it again only if you confirm Send to Facebook again.</span></div>` : ''}` : html`
            <p class="small"><strong>Post it by hand:</strong> your Facebook Page → Create post → Photo/video → add the slides in order 1 → ${d.slideFiles.length} → paste the caption → Post. Then mark it here.</p>
            <details class="small"><summary>Publish from the app instead (needs)</summary><ul>${fbMissing.map((m) => html`<li>${m}</li>`)}</ul></details>`}
          <form class="row posted-form" data-platform="facebook">${field({ label: 'Facebook post link (optional)', name: 'url', value: '' })}<button class="btn" type="submit">Mark posted on Facebook</button></form>`}
      </div>
      <div class="card">
        <h3>YouTube</h3>
        ${d.ytUrl || d.ytPostedAt ? html`<div class="alert good"><span>Posted on YouTube${safeUrl(d.ytUrl) ? html`: <a href="${d.ytUrl}" target="_blank" rel="noopener noreferrer">${d.ytUrl}</a>` : ''}</span></div>` : html`
          <p class="small">YouTube has no API for image posts, so this one is by hand: <a href="https://studio.youtube.com" target="_blank" rel="noopener noreferrer">YouTube Studio</a> → <strong>Create</strong> (top right) → <strong>Create post</strong> → add the slide pictures → paste the caption → Post. Then mark it here.</p>
          <form class="row posted-form" data-platform="youtube">${field({ label: 'YouTube post link (optional)', name: 'url', value: '' })}<button class="btn" type="submit">Mark posted on YouTube</button></form>`}
      </div>` : ''}

    ${hasDmBox(d) ? html`<div data-dm-box></div>` : ''}`;
}

/** A post that may get a Comment → DM rule (set before or after it is on Instagram, like a video's). */
const hasDmBox = (d) => Boolean(d.spec) && !['generating', 'failed', 'rejected'].includes(d.state);

/** The same Comment → DM box a video has in Community, for this post's Instagram carousel. */
async function drawDmBox(el, id, title) {
  const box = el.querySelector('[data-dm-box]');
  if (!box) return;
  try {
    const dm = await api('GET', `/api/content/${encodeURIComponent(id)}/keyword-dm`);
    const why = dmWhyOff(dm);
    mount(box, html`<h2>Comment → DM <span class="small muted">· Instagram only</span></h2>
      <p class="small muted">Whoever comments the keyword under this carousel gets your DM: one per comment, within 7 days of it, once per person. It starts once the app has published the carousel: one marked posted by hand has no Instagram id, so its comments cannot be read.</p>
      ${why ? html`<div class="alert warn">${why}</div>` : ''}
      ${dmCard({ ...dm, id, title }, { noun: 'post' })}`);
    wireDmCards(box, () => drawDmBox(el, id, title), { noun: 'post' });
  } catch (err) {
    mount(box, html`<div class="alert danger"><span>Comment → DM: ${err.message}</span></div>`);
  }
}

async function drawDetail(el, id, refresh) {
  stopPolling();
  let d;
  try {
    d = await api('GET', `/api/image-posts/${encodeURIComponent(id)}`);
  } catch (err) {
    mount(el, html`<div class="alert danger"><span>${err.message}</span></div><a class="btn" href="#/posts">All posts</a>`);
    return;
  }
  mount(el, detailView(d));
  drawDmBox(el, id, d.title);
  if (d.job || d.checking) timer = setTimeout(() => drawDetail(el, id, refresh), 5000);
  const thumbs = el.querySelectorAll('[data-thumb]');
  wireCarousels(el, (i) => thumbs.forEach((t, j) => t.classList.toggle('on', j === i)));
  const big = el.querySelector('.ig-big');
  thumbs.forEach((t) => t.querySelector('img').addEventListener('click', () => big?.goTo?.(Number(t.dataset.thumb))));

  el.querySelector('.caption-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = readForm(e.target);
    act(e.submitter, () => api('PUT', `/api/image-posts/${id}/caption`, { caption: f.caption, hashtags: String(f.hashtags ?? '').split(/\s+/).filter(Boolean) }), 'Caption saved (approve again)').then((r) => r && drawDetail(el, id, refresh));
  });
  el.querySelector('[data-copy]')?.addEventListener('click', async () => toast((await copyText(d.caption ?? '')) ? 'Caption + hashtags copied' : 'Copy failed: select the text by hand', ''));
  el.querySelector('[data-approve]')?.addEventListener('click', (e) => act(e.currentTarget, () => api('POST', `/api/image-posts/${id}/approve`), 'Approved').then((r) => r && drawDetail(el, id, refresh)));
  el.querySelector('[data-publish]')?.addEventListener('click', (e) => act(e.currentTarget, () => api('POST', `/api/image-posts/${id}/publish`), 'Publishing to Instagram…').then((r) => r && drawDetail(el, id, refresh)));
  el.querySelector('[data-publish-fb]')?.addEventListener('click', (e) => act(e.currentTarget, () => api('POST', `/api/image-posts/${id}/publish-facebook`), 'Publishing to Facebook…').then((r) => r && drawDetail(el, id, refresh)));
  // The one way to send an unconfirmed post again: he is asked first, and the request names the send he was asked about.
  el.querySelector('[data-send-fb-again]')?.addEventListener('click', () => modal('Send to Facebook again?', html`
      <p class="small"><strong>Check your Facebook Page first.</strong> If the post is already there, close this and mark it as posted. Sending again can create a second post.</p>
      <form><button class="btn primary" type="submit">Send to Facebook again</button></form>`.toString(), {
    onMount: (body, close) => body.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      act(e.submitter, () => api('POST', `/api/image-posts/${id}/send-facebook-again`, { confirm: true, sentAt: d.facebookSendAgain.sentAt }), 'Sending to Facebook again…').then((r) => { if (r) { close(); drawDetail(el, id, refresh); } });
    }),
  }));
  el.querySelector('[data-publish-all]')?.addEventListener('click', () => {
    const platforms = [];
    if (!d.igPostedAt && d.instagram?.ready) platforms.push('Instagram');
    if (!d.fbPostedAt && d.facebook?.ready) platforms.push('Facebook');
    const platformList = platforms.join(' and ');
    modal('Publish this post?', html`
      <p class="small">The app will now post to <strong>${platformList}</strong>. YouTube is by hand (see below).</p>
      <ul class="small">
        ${platforms.includes('Instagram') ? html`<li><strong>Instagram</strong>: carousel with ${d.slideFiles?.length ?? 0} pictures + caption</li>` : ''}
        ${platforms.includes('Facebook') ? html`<li><strong>Facebook</strong>: same pictures + caption</li>` : ''}
        <li><strong>YouTube</strong>: YouTube Studio → Create → Create post → add pictures → paste caption → Post. Mark it here after.</li>
      </ul>
      <form><button class="btn primary" type="submit">Publish now</button></form>`.toString(), {
      onMount: (body, close) => body.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        act(e.submitter, () => api('POST', `/api/image-posts/${id}/publish-all`), 'Publishing…').then((r) => { if (r) { close(); drawDetail(el, id, refresh); } });
      }),
    });
  });
  el.querySelector('[data-reject]')?.addEventListener('click', () => modal('Reject this post', html`<form>${field({ label: 'Why? (optional, helps the next one)', name: 'reason', value: '' })}<button class="btn" type="submit">Reject</button></form>`.toString(), {
    onMount: (body, close) => body.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      act(e.submitter, () => api('POST', `/api/image-posts/${id}/reject`, { reason: readForm(e.target).reason || null }), 'Rejected').then((r) => { if (r) { close(); drawDetail(el, id, refresh); } });
    }),
  }));
  el.querySelectorAll('[data-rewrite]').forEach((b) => b.addEventListener('click', async () => {
    // the same template by default; Auto or any other template that suits this kind of post
    const opts = await api('GET', '/api/image-posts/options').catch(() => null);
    const same = d.template ?? 'classic';
    const choices = [{ value: same, label: `${TEMPLATE_NAMES[same] ?? same} (same as now)` }, ...(same === 'auto' ? [] : [{ value: 'auto', label: 'Auto' }]),
      ...(opts?.templates ?? []).filter((t) => t.id !== same && t.kinds.includes(d.kind)).map((t) => ({ value: t.id, label: t.name }))];
    modal('Rewrite with the AI', html`<form>${field({ label: 'What should change? (optional)', name: 'instructions', value: '' })}${field({ label: 'Template', name: 'template', type: 'select', value: same, options: choices })}<button class="btn primary" type="submit">Rewrite</button></form>`.toString(), {
      onMount: (body, close) => body.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = readForm(e.target);
        act(e.submitter, () => api('POST', `/api/image-posts/${id}/rewrite`, { instructions: f.instructions || null, template: f.template || null })).then((r) => { if (r) { close(); location.hash = `#/posts/${r.post.id}`; } });
      }),
    });
  }));
  // An imported design is never edited: the copy is a new post (the import stays as it is).
  el.querySelector('[data-copy-template]')?.addEventListener('click', (e) => act(e.currentTarget, () => api('POST', `/api/image-posts/${id}/copy-to-template`, {}), 'A copy was made. You can edit it.').then((r) => { if (r) location.hash = `#/posts/${r.post.id}`; }));
  el.querySelector('[data-run-checks]')?.addEventListener('click', (e) => act(e.currentTarget, () => api('POST', `/api/image-posts/${id}/run-checks`, {}), 'The checks are running.').then((r) => r && drawDetail(el, id, refresh)));
  el.querySelector('[data-edit]')?.addEventListener('click', () => modal('Edit slide text', slideEditor(d).toString(), {
    wide: true,
    onMount: (body, close) => body.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      act(e.submitter, () => api('PUT', `/api/image-posts/${id}/slides`, { slides: readSlides(e.target, d) }), 'Saved: drawing again…').then((r) => { if (r) { close(); drawDetail(el, id, refresh); } });
    }),
  }));
  el.querySelectorAll('[data-hook]').forEach((b) => b.addEventListener('click', (e) => {
    const hook = d.spec.hookOptions?.[Number(b.dataset.hook)];
    if (!hook) return;
    act(e.currentTarget, () => api('POST', `/api/image-posts/${id}/hook`, { hook }), 'Hook updated — cover rebuilding…').then((r) => r && drawDetail(el, id, refresh));
  }));
  el.querySelector('.photo-search')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = String(readForm(e.target).q ?? '').trim();
    const box = el.querySelector('.photo-results');
    if (q.length < 2) return toast('Enter what to show in the photo, e.g. "Tesla Roadster"', 'bad');
    act(e.submitter, async () => {
      mount(box, html`<div class="small muted">Searching Wikimedia Commons…</div>`);
      const data = await api('POST', `/api/image-posts/${id}/photos/search`, { q });
      mount(box, photoResults(d, data));
      box.querySelectorAll('[data-photo]').forEach((b) => b.addEventListener('click', (ev) => {
        const p = data.results[Number(b.dataset.photo)];
        if (!p) return;
        const cover = b.dataset.use === 'cover';
        act(ev.currentTarget, () => api('POST', `/api/image-posts/${id}/photos`, { title: p.title, use: cover ? 'cover' : 'slide', after: 0 }),
          cover ? 'Adding to cover — slides rebuilding…' : 'Building photo slide…').then((r) => r && drawDetail(el, id, refresh));
      }));
      return data;
    });
  });
  el.querySelectorAll('.posted-form').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = readForm(e.target).url || null;
    act(e.submitter, () => api('POST', `/api/image-posts/${id}/posted`, { platform: form.dataset.platform, url }), 'Marked as posted').then((r) => r && drawDetail(el, id, refresh));
  }));
  const picForm = el.querySelector('.shot-form');
  const picKind = () => picForm?.querySelector('input[name="pic"]:checked')?.value ?? 'screenshot';
  picForm?.querySelectorAll('input[name="pic"]').forEach((r) => r.addEventListener('change', () => {
    picForm.querySelectorAll('[data-pic]').forEach((p) => { p.hidden = p.dataset.pic !== picKind(); });
  }));
  picForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const file = form.querySelector('input[type="file"]').files[0];
    const f = readForm(form);
    const photo = picKind() === 'photo';
    const credit = String(f.credit ?? '').trim();
    if (!file) return toast('Choose the picture first', 'bad');
    if (photo && !credit) return toast('Write the photo credit: who took it and the licence', 'bad');
    if (photo && !f.rights) return toast('Tick that you may use this photo', 'bad');
    if (!photo && !f.checked) return toast('Look for personal details in the screenshot first, then tick the box', 'bad');
    act(e.submitter, async () => {
      const q = new URLSearchParams(photo
        ? { kind: 'image', usage_rights: ['cc', 'licensed', 'owned'].includes(f.usage) ? f.usage : 'cc', filename: file.name || 'photo.jpg', attribution: credit, rights_note: 'Real photo on an image post, credit shown on the slide' }
        : { kind: 'screenshot', usage_rights: 'owned', filename: file.name || 'screenshot.png' });
      const asset = await api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'image/png' } });
      if (!photo) await api('POST', `/api/assets/${asset.id}/privacy-checked`);
      return api('POST', `/api/image-posts/${id}/shots`, { assetId: asset.id, heading: f.heading || null, caption: f.caption || null, after: Number(f.after), ...(photo ? { credit } : {}) });
    }, photo ? 'Photo added: drawing again…' : 'Screenshot added: drawing again…').then((r) => r && drawDetail(el, id, refresh));
  });
}

async function drawList(el) {
  stopPolling();
  let posts;
  let options;
  try {
    [posts, options] = await Promise.all([api('GET', '/api/image-posts'), api('GET', '/api/image-posts/options')]);
  } catch (err) {
    showError(err);
    return;
  }
  // R4-W1: the page is named "Image posts" (glossary), like its menu entry
  mount(el, html`
    <div class="spread"><h1>Image posts</h1></div>
    <p class="small muted">Image posts keep your feed alive between videos: AI and tech news people can trust, and AI tricks they save.</p>
    ${newPostForm(options)}
    ${dailyForm(options.daily, options.creator, options)}
    <h2>Your posts</h2>
    ${listView(posts)}`);
  el.querySelector('.daily-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = readForm(e.target);
    const imagePosts = { autoDraftPerDay: Number(f.perDay), ai: f.ai, aiNote: Boolean(f.aiNote), template: f.template || 'auto', ...(options.creator?.set ? { creator: { onCover: Boolean(f.onCover) } } : {}) };
    act(e.submitter, () => api('PUT', '/api/settings', { imagePosts }), 'Saved (new and redrawn posts use it)').then((r) => r && drawList(el));
  });
  wireCarousels(el);
  const panels = el.querySelectorAll('[data-kind-panel]');
  const showKind = () => {
    const k = el.querySelector('input[name="kind"]:checked')?.value;
    panels.forEach((p) => { p.hidden = p.dataset.kindPanel !== k; });
    // templates that do not suit this kind are greyed out; a greyed-out choice falls back to Auto
    el.querySelectorAll('.tpl-card[data-kinds]').forEach((card) => {
      const suits = card.dataset.kinds.split(' ').includes(k);
      const input = card.querySelector('input');
      input.disabled = !suits;
      card.classList.toggle('off', !suits);
      if (!suits && input.checked) el.querySelector('input[name="template"][value="auto"]').checked = true;
    });
  };
  el.querySelectorAll('input[name="kind"]').forEach((r) => r.addEventListener('change', showKind));
  showKind();
  el.querySelector('[data-make]').addEventListener('click', (e) => {
    const kind = el.querySelector('input[name="kind"]:checked')?.value;
    const val = (n) => el.querySelector(`[name="${n}"]`)?.value || null;
    const body = { kind, instructions: val('instructions'), template: el.querySelector('input[name="template"]:checked')?.value ?? 'auto' };
    if (kind === 'news') body.topicId = val('topicId');
    if (kind === 'daily') body.theme = val('themeDaily');
    if (kind === 'work') body.theme = val('themeWork');
    act(e.currentTarget, () => api('POST', '/api/image-posts', body), 'Making the post… (about a minute)').then((r) => { if (r) location.hash = `#/posts/${r.post.id}`; });
  });
  if (posts.some((p) => p.state === 'generating')) timer = setTimeout(() => drawList(el), 8000);
}

export function render(el, rest = []) {
  const id = rest[0];
  if (id) drawDetail(el, id, () => drawDetail(el, id));
  else drawList(el);
  return { destroy: stopPolling };
}
