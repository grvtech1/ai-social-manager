/**
 * Home → "Meri videos": every video in data\uploads\my-videos (posted or only recorded), with the
 * views of the posts linked to it in Results → Published links, and every video the app published
 * (its chosen cover and each post's numbers). Click a card to play it here.
 * All layout via CSS classes (CSP blocks inline style="...").
 */
import { act, api, html, modal, num, fmtDate } from '../lib.js';

const PLATFORM = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
const SHORT = { youtube: 'YT', instagram: 'IG', facebook: 'FB' };

const views = (p) => (p.views === null || p.views === undefined ? '—' : num(p.views));
// Only plain https links become clickable (a stored javascript: or file link would run or open on click).
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? u : null);
const when = (v) => (v.publishedAt ? `Post: ${fmtDate(v.publishedAt, false)}` : `Folder mein: ${fmtDate(v.addedAt, false)}`);

// What a video's numbers say (src/analytics/why-views.js), in a few words for its card; the pop-up has the sentence.
const WHY_SHORT = { opening: '⚠ Opening ne log kho diye', middle: '⚠ Log jaldi chale gaye', held: '✓ Log ruke, aage nahi gaya', good: '✓ Achha chala', mixed: '• Theek-thaak' };
const whyLine = (v) => (v.why && WHY_SHORT[v.why.key] ? html`<p class="small mv-why mv-why-${v.why.key}" title="${v.why.text}">${WHY_SHORT[v.why.key]}</p>` : '');

/** A post with no number yet where one should be: a button that asks for it again. */
const missingChip = (p) => html`<button class="mv-chip mv-chip-${p.platform} mv-chip-missing" type="button" data-collect="${p.id}" title="${PLATFORM[p.platform] ?? p.platform}: numbers nahi aaye, dobara maango">${SHORT[p.platform] ?? p.platform} ⟳</button>`;

function chips(v) {
  if (!v.posts.length) return html`<div class="mv-chips"><span class="mv-chip mv-chip-none">Link nahi juda</span></div>`;
  return html`<div class="mv-chips">${v.posts.map((p) => {
    if (p.missing && v.source === 'app') return missingChip(p);
    return safeUrl(p.url)
      ? html`<a class="mv-chip mv-chip-${p.platform}" href="${p.url}" target="_blank" rel="noopener noreferrer" title="${PLATFORM[p.platform] ?? p.platform} par kholo">${SHORT[p.platform] ?? p.platform} ${views(p)}</a>`
      : html`<span class="mv-chip mv-chip-${p.platform}">${SHORT[p.platform] ?? p.platform} ${views(p)}</span>`;
  })}</div>${v.source === 'app' && v.posts.some((p) => p.missing) ? html`<p class="small muted mv-missing">Numbers nahi aaye: ⟳ dabao, app dobara maangega.</p>` : ''}`;
}

/** The section, or an empty state that names the folder. `data` = /api/my-videos (null if it failed). */
export function myVideosSection(data) {
  if (!data) return '';
  const list = data.videos ?? [];
  const hint = html`<p class="small muted mv-hint">App se post hui videos yahan apne aap aati hain. Bahar post ki video: folder <code>${data.folder}</code> mein daalo, aur views ke liye <a href="#/analytics">Results → Published links</a> mein link jodo aur "Video file" chuno.</p>`;
  const body = list.length
    ? html`<div class="grid g4 vid-grid">${list.map((v) => html`
        <div class="vid-card">
          <button class="mv-open" type="button" data-play="${v.name}" aria-label="Play: ${v.title}">
            <div class="vc-img mv-img">
              ${v.coverUrl ? html`<img src="${v.coverUrl}" alt="" loading="lazy" class="vc-img-cover">` : html`<div class="vc-placeholder">&#9654;</div>`}
              <span class="mv-play" aria-hidden="true">&#9654;</span>
            </div>
          </button>
          ${chips(v)}
          ${whyLine(v)}
          <div class="vc-t"><button class="mv-title" type="button" data-play="${v.name}">${v.title}</button></div>
          <div class="small muted">${when(v)}</div>
        </div>`)}
      </div>`
    : html`<div class="empty">Abhi koi video nahi. App se post karo, ya apni posted/recorded video (MP4) is folder mein daalo: yahan dikh jayegi.</div>`;
  return html`
    <div class="home-vids-header">
      <h3 class="home-section-title">Meri videos</h3>
      <a href="#/analytics" class="home-see-all">Numbers &rarr;</a>
    </div>
    ${hint}
    ${body}`;
}

function player(v) {
  const links = v.posts.length
    ? html`<div class="mv-chips">${v.posts.map((p) => {
      const text = `${PLATFORM[p.platform] ?? p.platform}: ${views(p)} views${p.likes !== null && p.likes !== undefined ? ` · ${num(p.likes)} likes` : ''}${p.stayed ? ` · ${p.stayed}` : ''}`;
      return safeUrl(p.url) ? html`<a class="btn sm" href="${p.url}" target="_blank" rel="noopener noreferrer">${text}</a>` : html`<span class="btn sm">${text}</span>`;
    })}</div>`
    : html`<p class="small muted">Yeh video abhi kisi post se nahi judi. Post ho gayi hai to Results → Published links mein link jodo aur "Video file" mein <strong>${v.name}</strong> chuno.</p>`;
  modal(v.title, html`
    <video class="mv-player" controls autoplay playsinline preload="metadata" src="${v.videoUrl}" ${v.coverUrl ? html`poster="${v.coverUrl}"` : ''}></video>
    ${links}
    ${v.why && WHY_SHORT[v.why.key] ? html`<p class="small mv-why-full">${v.why.text} <a href="#/analytics">Results → Views kyun?</a></p>` : ''}
    <p class="help">${v.source === 'app' ? 'App se publish hui' : v.name}${v.sizeMb === null || v.sizeMb === undefined ? '' : ` · ${num(v.sizeMb, 1)} MB`} · ${when(v)}</p>`.toString(), {
    onClose: () => document.querySelector('#modal-root video')?.pause(),
  });
}

/** Click a card → play the video in a pop-up; ⟳ on a post with no numbers asks for them again. */
export function wireMyVideos(el, data) {
  el.querySelectorAll('[data-play]').forEach((b) => {
    b.onclick = () => {
      const v = data?.videos?.find((x) => x.name === b.dataset.play);
      if (v?.videoUrl) player(v);
    };
  });
  el.querySelectorAll('[data-collect]').forEach((b) => {
    b.onclick = () => act(b, () => api('POST', `/api/posts/${encodeURIComponent(b.dataset.collect)}/collect`), 'Numbers maange: ek-do minute mein yahan dikhenge');
  });
}
