// R4-V2 P6-B1: the carousel editor (one image post). detailHtml() turns the post model (posts.api.js buildDetail) into markup:
// back link and title, ONE status box (a sentence and at most one primary: Approve, then Publish to Instagram), then three columns on a
// laptop: the slide strip (aria-current), the big 4:5 slide (role=img with a text label) with its tools, and the forms (slide text, caption
// and hashtags, Value check, Look, Where it goes). On a phone the strip becomes a row and Look, Checks and Where start closed.
// The pictures are the real ones the app drew. Every text comes from strings/en.js (block `posts`). No inline style, no handler attribute.
import { html } from '../../core/dom.js';
import { button, icon, fmt, fmtHtml, plural, attr, safeLang } from '../../ui/button.js';
import { field } from '../../ui/field.js';
import { optionCard } from '../../ui/option-card.js';
import { STRINGS } from '../../strings/en.js';
import { postTag, technicalHtml } from './list.view.js';
import { LIMITS, canAddSlide, langOf, unsavedChanges } from './posts.api.js';
import { slideDesign } from './posts.design.js';

const T = STRINGS.posts;
const D = T.design;
const PLATFORMS = Object.freeze([['instagram', 'Instagram'], ['facebook', 'Facebook'], ['youtube', 'YouTube']]);
const MARKABLE = new Set(['approved', 'publishing', 'published']);
const words = (s) => String(s ?? '').replace(/[*|]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
const chevron = () => icon('chev-r');

const isOpen = (ui, id) => ui.sections?.[id] ?? ui.open ?? true;
const section = (ui, id, summary, body, force = false) => html`<details class="pp-psec" id="pp-sec-${id}"${attr('open', force || isOpen(ui, id) ? true : null)}><summary><span class="h3">${summary}</span>${chevron()}</summary>${body}</details>`;

// ---------- status box ----------
/** After Export picture: where the picture is, drawn like the video export draws its folder. Only on an approved single. */
function exportedLine(m, ui) {
  return ui.exported?.dir && m.design?.single && m.state === 'approved' ? html`<p class="status-sub">${D.single.saved}</p><p class="status-sub"><code class="pp-exportdir mono">${ui.exported.dir}</code></p>` : '';
}

function statusBox(m, ui) {
  const s = m.status;
  const primary = s.primary ? button({ variant: 'neo', size: 'lg', label: s.primary.label, action: s.primary.action, busy: s.primary.busy, disabledReason: unsavedChanges(m, ui).count ? T.actions.unsaved : s.primary.reason ?? (s.primary.action === 'approve' ? m.imported?.approveBlocked ?? null : null) }) : '';
  return html`<div class="statusbox" data-tone="${s.tone}"><div>${postTag(s.tag, m.state)}<p class="status-line">${s.line}</p>${s.sub ? html`<p class="status-sub">${s.sub}</p>` : ''}${s.notes?.map((line) => html`<p class="status-sub">${line}</p>`) ?? ''}${exportedLine(m, ui)}${s.error ? html`<p class="status-sub pp-warn">${s.error}</p>` : ''}${s.technical ? technicalHtml(s.technical) : ''}</div>${primary}</div>${ui.error ? html`<div class="errbox pp-perr" id="pp-perr">${icon('alert')}<p class="errbox-what">${ui.error}</p></div>` : ''}`;
}

// ---------- imported design: what it is, why nothing can be edited, and the two things that can be done ----------
function importBanner(m) {
  const i = m.imported;
  if (!i) return '';
  const I = T.imported;
  const run = i.status === 'saved_unchecked' ? button({ size: 'sm', variant: 'quiet', label: i.checking ? I.checking : I.runChecks, icon: 'refresh', action: 'run-checks', busy: i.checking, disabledReason: i.canRunChecks ? null : I.checking }) : '';
  return html`<div class="pp-pimport" role="note"><p class="small"><strong>${i.label}</strong>${i.note ? html` · ${i.note}` : ''}</p>${i.problems.length ? html`<ul class="small pp-warn">${i.problems.map((p) => html`<li>${p}</li>`)}${i.moreProblems ? html`<li>${fmt(I.more, { n: i.moreProblems })}</li>` : ''}</ul>` : ''}<p class="small pp-muted" id="pp-import-why">${i.why}</p>${i.pngOnly ? '' : html`<p class="small pp-muted">${I.copyHelp}</p>`}<div class="pp-prow">${i.pngOnly ? html`<button class="btn btn-sm" type="button" data-action="copy-to-template" aria-disabled="true" aria-describedby="pp-import-why">${icon('copy')}${I.copy}</button>` : button({ size: 'sm', label: I.copy, icon: 'copy', action: 'copy-to-template' })}${run}</div></div>`;
}

// ---------- slide strip, big slide, tools ----------
function strip(m, sel) {
  if (m.design?.single) return '';
  const items = m.slides.map((s) => html`<li><button class="pp-pthumb" type="button" data-action="pslide" data-i="${s.index}"${attr('aria-current', s.index === sel ? 'true' : null)} aria-label="${s.label}">${s.image ? html`<img src="${s.image}" alt="" loading="lazy" decoding="async" width="216" height="270">` : html`<span class="pp-pnoimg"></span>`}<span class="pp-pn mono" aria-hidden="true">${s.n}</span></button></li>`);
  const sources = m.design?.sourcesPage ? html`<li><span class="pp-pthumb" role="img" aria-label="${D.sources.label}"><img src="${m.design.sourcesPage}" alt="" loading="lazy" decoding="async" width="216" height="270"></span></li>` : '';
  return html`<div class="pp-pleft"><ol class="pp-pstrip" aria-label="${T.detail.stripLabel}">${items}${sources}</ol></div>`;
}

function limits(m) {
  if (m.design?.single) return '';
  if (m.design?.sourcesPage) return html`<p class="small pp-muted pp-plimits">${D.sources.limits}</p>`;
  const add = canAddSlide(m.slides);
  // two clean sentences; a full post says it once ("That is the most a post can have"), it does not add the "at most" sentence of the Duplicate button after the counts
  const line = fmt(add.ok ? T.slide.limits : T.slide.limitsFull, { n: m.limits.count, max: m.limits.max, min: m.limits.min });
  return html`<p class="small pp-muted pp-plimits">${line}</p>`;
}

/**
 * The actions on the slide in view: Move slide N up / down, Duplicate slide N, and Remove for his own photo or screenshot. Each label says which slide.
 * A button that cannot work (the cover, the last slide, the look's order, 4 to 9 slides) or while text is unsaved is aria-disabled, never hidden, and
 * the reasons are one visible line the buttons point to (aria-describedby). The result of the last action is the line under the buttons (see stage).
 */
function tools(m, s, ui) {
  if (m.imported) { // the same buttons, all off, with the reason they point to
    const off = [['slide-up', fmt(T.slide.up, { n: s.n })], ['slide-down', fmt(T.slide.down, { n: s.n })], ['slide-copy', fmt(T.slide.copy, { n: s.n })], ...(m.design?.on ? [['slide-single', D.slideTools.single], ['undo', D.slideTools.undo]] : [])];
    return html`<div class="pp-ptools" role="group" aria-label="${fmt(T.detail.slideSaid, { i: s.n, n: m.slides.length })}">${off.map(([action, label]) => html`<button class="btn btn-sm" type="button" data-action="${action}" aria-disabled="true" aria-describedby="pp-import-why">${label}</button>`)}</div>`;
  }
  if (!m.editable || m.busy || m.design?.single) return '';
  const dirty = unsavedChanges(m, ui).count > 0;
  const remove = s.type === 'shot' ? { ok: s.canRemove, reason: s.reason } : null;
  const rules = [['slide-up', fmt(T.slide.up, { n: s.n }), s.moves.up], ['slide-down', fmt(T.slide.down, { n: s.n }), s.moves.down], ['slide-copy', fmt(T.slide.copy, { n: s.n }), s.moves.copy]];
  if (remove) rules.push(['slide-remove', T.slide.remove, remove]);
  const off = (rule) => dirty || !rule.ok;
  const buttons = rules.map(([action, label, rule]) => html`<button class="btn btn-sm" type="button" data-action="${action}"${attr('aria-disabled', off(rule) ? 'true' : null)}${attr('aria-describedby', off(rule) ? 'pp-ptool-why' : null)}>${label}</button>`);
  const reasons = [...new Set([...rules.filter(([, , rule]) => !rule.ok).map(([, , rule]) => rule.reason), ...(dirty ? [T.actions.unsaved] : [])])];
  const why = reasons.length ? html`<p class="small pp-muted pp-ptool-why" id="pp-ptool-why">${reasons.join(' ')}</p>` : '';
  const note = remove || s.locked ? '' : html`<p class="small pp-muted">${s.reason}</p>`;
  return html`<div class="pp-ptools" role="group" aria-label="${fmt(T.detail.slideSaid, { i: s.n, n: m.slides.length })}">${buttons}</div>${why}${note}`;
}

/** Make one picture from this slide, and Undo last change: off with a reason, never hidden (design tools only; an imported post has them in tools()). */
function designButtons(m, s, ui) {
  if (!m.design?.on || m.imported) return '';
  const r = slideDesign(m, s);
  const dirty = unsavedChanges(m, ui).count > 0;
  const rules = [...(m.design.single ? [] : [['slide-single', D.slideTools.single, r.single]]), ['undo', D.slideTools.undo, r.undo]]; // a single is not made into a single again
  const off = (rule) => dirty || !rule.ok;
  const buttons = rules.map(([action, label, rule]) => html`<button class="btn btn-sm" type="button" data-action="${action}"${attr('aria-disabled', off(rule) ? 'true' : null)}${attr('aria-describedby', off(rule) ? 'pp-dtool-why' : null)}>${label}</button>`);
  const reasons = [...new Set([...rules.filter(([, , rule]) => !rule.ok).map(([, , rule]) => rule.reason), ...(dirty ? [T.actions.unsaved] : [])])];
  const why = reasons.length ? html`<p class="small pp-muted pp-ptool-why" id="pp-dtool-why">${reasons.join(' ')}</p>` : '';
  return html`<div class="pp-ptools" role="group" aria-label="${D.slideTools.label}">${buttons}</div>${why}${r.note ? html`<p class="small pp-muted">${r.note}</p>` : ''}`;
}

function stage(m, s, ui) {
  const prev = s.index === 0;
  const next = s.index === m.slides.length - 1;
  const picture = s.image ? html`<img src="${s.image}" alt="" decoding="async" width="1080" height="1350">` : html`<p class="small pp-muted">${T.detail.noImage}</p>`;
  const nav = html`<div class="pp-pnav"><button class="btn btn-icon" type="button" data-action="pprev" aria-label="${T.detail.prev}"${attr('aria-disabled', prev ? 'true' : null)}>${icon('chev-l')}</button><span class="mono" id="pp-pos">${fmt(T.detail.position, { i: s.n, n: m.slides.length })}</span><button class="btn btn-icon" type="button" data-action="pnext" aria-label="${T.detail.next}"${attr('aria-disabled', next ? 'true' : null)}>${icon('chev-r')}</button></div>`;
  const dl = s.image ? html` · <a class="pp-link" href="${s.image}" download="slide-${String(s.n).padStart(2, '0')}.jpg">${fmt(T.where.download, { n: s.n })}</a>` : '';
  return html`<figure class="pp-pstage"><div class="pp-pbig" id="pp-big" role="img" aria-label="${s.label}">${picture}</div>${nav}<figcaption class="small pp-muted">${T.detail.drawnNote}${dl}</figcaption>${tools(m, s, ui)}${designButtons(m, s, ui)}${ui.result ? html`<p class="small pp-result">${ui.result}</p>` : ''}</figure>`;
}

// ---------- forms ----------
function slideForm(m, s, ui) {
  if (m.imported) return html`<p class="small pp-muted">${m.imported.why}</p>`;
  if (!m.editable || m.busy || !s.fields.length) return m.editable && !m.busy ? html`<p class="small pp-muted">${T.slide.noFields}</p>` : '';
  const draft = ui.drafts?.[s.index] ?? {};
  const valueOf = (f) => draft[f.key] ?? s.values[f.key];
  const inputs = s.fields.map((f) => field({
    id: `pf-${f.key}`, label: f.label, type: f.multiline ? 'textarea' : 'text', value: valueOf(f), max: f.max ?? undefined, counter: Boolean(f.max), lang: langOf(valueOf(f)),
    attrs: { 'data-slide-field': f.key, ...(f.multiline ? { rows: f.list ? 4 : 3 } : {}) },
  }));
  const n = words(s.fields.map(valueOf).join(' '));
  const kind = s.isCover ? T.slide.cover : s.isLast && s.type === 'cta' ? T.slide.last : s.type;
  const hooks = s.isCover && m.hooks.length ? html`<div class="pp-hooks"><p class="small pp-muted">${T.slide.hooksNote}</p><ul>${m.hooks.map((h, i) => html`<li><span class="pp-hook-text" lang="hi-Latn">${h.replace(/\*/g, '')}</span><button class="btn btn-sm" type="button" data-action="hook" data-i="${i}">${T.slide.useHook}</button></li>`)}</ul></div>` : '';
  return html`<fieldset class="pp-pform" id="pp-slideform"><legend class="h3">${fmt(T.slide.textTitle, { i: s.n })} <span class="small pp-muted">· ${kind}</span></legend>${inputs}<p class="hint"><span data-n="words">${n}</span> ${T.slide.words[n === 1 ? 'one' : 'other']} · ${T.slide.wordsTip}</p><p class="small pp-muted">${T.slide.starNote}</p><div class="pp-prow">${button({ size: 'sm', label: T.slide.save, action: 'slide-save' })}</div>${hooks}</fieldset>`;
}

function chips(tags, ui, editable) {
  const items = tags.map((t) => html`<li><span lang="en">${t}</span>${editable ? html`<button class="btn btn-icon btn-sm" type="button" data-action="tag-remove" data-tag="${t}" aria-label="${fmt(T.caption.remove, { tag: t })}">${icon('x')}</button>` : ''}</li>`);
  return html`<ul class="pp-tagchips" id="pp-tags" aria-labelledby="pp-tags-l">${items}</ul>${ui.tagError ? html`<p class="err" id="pp-tag-err">${icon('alert')}<span>${ui.tagError}</span></p>` : ''}`;
}

function captionForm(m, ui) {
  const c = ui.caption ?? { text: m.caption.text, tags: m.caption.tags };
  const k = m.caption.counts;
  const sources = m.evidence.length ? html`<h2 class="h3">${T.check.sources}</h2><ul class="small pp-sources">${m.evidence.map((e) => html`<li>${e.url ? html`<a class="pp-link" href="${e.url}" target="_blank" rel="noopener noreferrer">${e.title}</a>` : e.title} · ${e.publisher}</li>`)}</ul>` : '';
  const copy = button({ size: 'sm', variant: 'quiet', label: T.caption.copy, icon: 'copy', action: 'copy' });
  if (!m.editable && !m.imported?.pngOnly) return html`<section class="pp-pform"><h2 class="h3">${T.caption.title}</h2><p class="pp-capro">${c.text}</p><p class="small">${c.tags.join(' ')}</p><div class="pp-prow">${copy}</div>${sources}</section>`;
  const hint = html`${fmtHtml(T.caption.counter, { n: html`<span data-n="cap">${k.chars}</span>`, max: LIMITS.captionMax.toLocaleString('en-US') })} · ${fmtHtml(T.caption.withTags, { n: html`<span data-n="ig">${k.withTags}</span>`, max: LIMITS.captionWithTagsMax.toLocaleString('en-US') })} · ${T.caption.noLinks}`;
  const over = k.overInstagram ? html`<p class="err">${icon('alert')}<span>${fmt(T.caption.overInstagram, { max: LIMITS.captionWithTagsMax.toLocaleString('en-US') })}</span></p>` : '';
  const addRow = c.tags.length < LIMITS.hashtagsMax
    ? html`<div class="pp-prow"><label class="u-sr-only" for="pp-tag">${T.caption.addLabel}</label><input class="input" id="pp-tag" type="text" placeholder="${T.caption.addPlaceholder}" maxlength="41" autocomplete="off" lang="en">${button({ size: 'sm', label: T.caption.add, action: 'tag-add' })}</div>`
    : html`<p class="hint">${fmt(T.caption.atMax, { max: LIMITS.hashtagsMax })}</p>`;
  const alt = m.design?.on && m.design.single ? field({ id: 'pp-alt', label: D.single.altLabel, type: 'textarea', value: c.alt ?? m.design.altText, max: 420, attrs: { rows: 2, 'data-alt': '' } }) : '';
  return html`<fieldset class="pp-pform" id="pp-capform"><legend class="h3">${T.caption.title}</legend>${field({ id: 'pp-cap', label: T.caption.label, type: 'textarea', value: c.text, max: LIMITS.captionMax, hint, lang: langOf(c.text), attrs: { rows: 5, 'data-caption': '' } })}${over}<div class="field-box"><p class="field-label" id="pp-tags-l">${T.caption.tags} <span class="small pp-muted">· <span data-n="tags">${c.tags.length}</span> ${fmt(T.caption.tagsCount, { max: LIMITS.hashtagsMax })}</span></p>${chips(c.tags, ui, true)}${addRow}</div>${alt}<div class="pp-prow">${button({ size: 'sm', label: T.caption.save, action: 'caption-save' })}${copy}</div>${sources}</fieldset>`;
}

function valueChecks(m, ui) {
  if (!m.value) return '';
  const items = m.value.items.map((i) => html`<li class="${i.ok ? 'pp-ok' : 'pp-bad'}">${icon(i.ok ? 'check' : 'alert')}<span>${i.label}${i.critical && !i.ok ? html` <span class="small pp-muted">(${T.check.mustPass})</span>` : ''}${i.fix ? html`<span class="small"> ${i.fix}</span>` : ''}</span></li>`);
  const shrunk = m.issues.length ? html`<li class="pp-bad">${icon('alert')}<span>${fmt(T.check.shrunk, { list: m.issues.join(' · ') })}</span></li>` : '';
  const phone = (m.design?.phone ?? []).map((i) => html`<li class="pp-bad">${icon('alert')}<span>${i.sentence}</span></li>`);
  const anyway = m.state === 'review' && m.design?.approve?.anyway ? html`<div class="pp-prow pp-pdesign-row">${button({ size: 'sm', variant: 'quiet', label: D.checks.anyway, action: 'approve-anyway', disabledReason: unsavedChanges(m, ui).count ? T.actions.unsaved : null })}</div>` : '';
  return section(ui, 'checks', fmt(T.check.title, { passed: m.value.passed, total: m.value.total }), html`<ul class="pp-pchecks">${items}${shrunk}${phone}</ul>${anyway}`, m.design?.checksOpen === true);
}

function look(m, ui) {
  if (!m.editable) return '';
  const options = m.templates.map((t) => optionCard({ type: 'radio', name: 'ptpl', value: t.id, title: t.name, sub: t.disabled ? t.reason : t.help, checked: t.checked, disabled: t.disabled }));
  return section(ui, 'look', fmt(T.look.title, { name: m.templateName }), html`<p class="small pp-muted">${T.look.note}</p><div class="pp-tpls" role="radiogroup" aria-label="${T.look.label}">${options}</div><div class="pp-prow">${button({ size: 'sm', label: T.look.apply, icon: 'refresh', action: 'look-apply' })}</div>`);
}

function markForm(platform, name) {
  return html`<div class="pp-markbox"><p class="small">${T.where.markTitle}</p>${field({ id: `pm-url-${platform}`, label: T.where.markUrl, type: 'url', attrs: { 'data-mark-url': platform } })}<button class="btn btn-sm" type="button" data-action="mark-posted" data-platform="${platform}">${fmt(T.where.mark, { name })}</button></div>`;
}

function destination(m, platform, name, ui) {
  const w = m.where[platform];
  const missing = (w.missing ?? []).length ? html`<details class="small pp-missing"><summary>${T.where.missingTitle}</summary><ul>${w.missing.map((x) => html`<li>${x}</li>`)}</ul></details>` : '';
  let body;
  if (w.posted) body = html`<p class="small">${fmt(T.where.postedAt, { name })}${w.url ? html` · <a class="pp-link" href="${w.url}" target="_blank" rel="noopener noreferrer">${T.where.openPost}</a>` : ''}</p>`;
  else if (platform === 'instagram' && MARKABLE.has(m.state) && w.ready) {
    // Its own place to publish: after a run that put Facebook out first (state 'published'), this is the only way back for Instagram.
    body = html`<div class="pp-prow">${button({ size: 'sm', label: T.where.publishInstagram, action: 'publish', busy: m.busy, disabledReason: unsavedChanges(m, ui).count ? T.actions.unsaved : null })}</div>`;
  } else if (platform === 'facebook' && MARKABLE.has(m.state) && w.ready) {
    // Offered only for a send Facebook never confirmed, with no publish job running (the API says so): it asks first.
    const again = w.sendAgain ? button({ size: 'sm', variant: 'quiet', label: T.where.sendAgain, action: 'send-facebook-again', disabledReason: unsavedChanges(m, ui).count ? T.actions.unsaved : null }) : '';
    body = html`${w.halfSent ? html`<p class="small pp-warn">${T.where.facebookAgain}</p>` : ''}<div class="pp-prow">${button({ size: 'sm', label: w.page ? fmt(T.where.publishFacebookPage, { page: w.page }) : T.where.publishFacebook, action: "publish-facebook", busy: m.busy, disabledReason: unsavedChanges(m, ui).count ? T.actions.unsaved : null })}${again}</div>`;
  } else if (platform === 'youtube') body = html`<p class="small">${T.where.youtubeHow}</p>`;
  else body = missing;
  // The app could not confirm the platform has the post (or Instagram has it without a link yet): look first, whatever the post's state.
  const look = w.warning ?? (platform === 'instagram' && w.halfSent ? T.where.instagramAgain : null);
  const check = look && !w.posted ? html`<p class="small pp-warn">${look}</p>` : '';
  return html`<li class="pp-pdest"><p class="pp-pdest-name"><strong>${name}</strong> <span class="small">${destLine(m, platform)}</span></p>${check}${body}${!w.posted && MARKABLE.has(m.state) ? markForm(platform, name) : ''}</li>`;
}

function destLine(m, platform) {
  if (platform === 'instagram') return fmt(T.where.instagram, { pictures: m.where.pictures });
  return platform === 'facebook' ? T.where.facebook : T.where.youtube;
}

function where(m, ui) {
  if (m.design?.single) { // no places to post a single: only Reject, while it can be changed (design tools on)
    return m.design.on && m.editable ? html`<div class="pp-prow pp-pdesign-row">${button({ size: 'sm', variant: 'quiet', label: T.actions.reject, action: 'reject', disabledReason: m.busy ? T.actions.busy : null })}</div>` : '';
  }
  const list = PLATFORMS.map(([p, name]) => destination(m, p, name, ui));
  const reject = m.editable ? html`<div class="pp-prow">${button({ size: 'sm', variant: 'quiet', label: T.actions.reject, action: 'reject', disabledReason: m.busy ? T.actions.busy : null })}</div>` : '';
  return section(ui, 'where', T.where.title, html`<ul class="pp-pwhere">${list}</ul><p class="small pp-muted">${icon('clock')} ${T.where.schedule}</p>${reject}`);
}

// ---------- the page ----------
function making(m) {
  return html`<div class="pp-pempty"><div class="pp-ghostcar" aria-hidden="true"><span class="pp-slide pp-g3"></span><span class="pp-slide pp-g2"></span><span class="pp-slide pp-g1"></span></div><p>${T.detail.made}</p></div>`;
}

/** The post page. `ui` = { selected, open (laptop: true), sections: { look|checks|where: bool }, drafts, caption: { text, tags }, tagError, error }. */
export function detailHtml(m, ui = {}) {
  const sel = Math.min(Math.max(0, ui.selected ?? 0), Math.max(0, m.slides.length - 1));
  const s = m.slides[sel];
  const eyebrow = m.slides.length
    ? fmt(T.detail.eyebrowSlides, { kind: m.kindLabel, template: m.templateName, slides: plural(m.slides.length, T.list.slides) })
    : fmt(T.detail.eyebrow, { kind: m.kindLabel, template: m.templateName });
  const tools = button({ variant: 'quiet', size: 'sm', label: T.moreTools, href: `#/posts/${encodeURIComponent(m.id)}/tools` });
  const head = html`<div class="pp-prow"><a class="btn btn-quiet pp-back" href="#/posts">${icon('chev-l')}${T.back}</a>${tools}</div><header class="page-head"><p class="strip mono">${eyebrow}</p><h1 class="title" tabindex="-1"${attr('lang', safeLang(m.lang))}>${m.title}</h1></header>${statusBox(m, ui)}${importBanner(m)}`;
  if (!s) return html`<div class="pp-pdetail">${head}${m.imported?.pngOnly ? html`<div class="pp-ppanel">${captionForm(m, ui)}</div>` : making(m)}</div>`;
  const single = m.design?.on && m.design.single; // the short description of a single is asked for even before it has a caption
  return html`<div class="pp-pdetail">${head}${limits(m)}<div class="pp-pgrid3${m.design?.single ? ' pp-pgrid-single' : ''}">${strip(m, sel)}${stage(m, s, ui)}<div class="pp-ppanel">${slideForm(m, s, ui)}${m.caption.text || single ? captionForm(m, ui) : ''}${valueChecks(m, ui)}${look(m, ui)}${where(m, ui)}</div></div></div>`;
}

export function errorHtml(what) {
  return html`<a class="btn btn-quiet pp-back" href="#/posts">${icon('chev-l')}${T.back}</a><div class="errbox">${icon('alert')}<p class="errbox-what">${what}</p><div class="errbox-act">${button({ label: T.detail.retry, icon: 'refresh', action: 'retry' })}</div></div>`;
}
