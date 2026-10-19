/**
 * Home view — Design C "Bold Clean"
 * "Aaj ka kaam": single next step, 5-step track, Meri videos (data\uploads\my-videos), running video cards.
 * Uses /api/overview + /api/content/:id for cover URLs, and /api/my-videos for Meri videos.
 * NOTE: all layout via CSS classes — CSP style-src 'self' blocks inline style="...".
 */
import { api, act, html, raw, mount, badge, ago, state, toast } from '../lib.js';
import { myVideosSection, wireMyVideos } from './home-my-videos.js';
import { briefSection } from './home-brief.js';

const STEPS = ['Script', 'Record', 'Edit', 'Review', 'Post'];

function shorten(title, max = 44) {
  if (!title) return '';
  return title.length > max ? title.slice(0, max - 1) + '…' : title;
}

function stateHint(s) {
  return {
    idea: 'Idea', researched: 'Research done', scripted: 'Script ready',
    rendered: 'Edit done', review_required: 'Review karo',
    approved: 'Post karo', scheduled: 'Scheduled', published: 'Posted',
    failed: 'Failed', cancelled: 'Cancelled',
  }[s] ?? String(s).replace(/_/g, ' ');
}

function stateClass(s) {
  if (['review_required', 'rendered'].includes(s)) return 'hot';
  if (['approved', 'scheduled', 'published'].includes(s)) return 'warn';
  return '';
}

/** The most important next step for the Aaj ka kaam hero. */
function heroStep(o) {
  const c = o.counts ?? {};
  const q = o.reviewQueue ?? [];
  const ip = o.inProgress ?? [];

  if ((c.approved ?? 0) > 0) {
    const it = q.find((x) => x.state === 'approved') ?? ip.find((x) => x.state === 'approved');
    return { eyebrow: 'Agla kadam', headline: it ? shorten(it.title) + ' post karo.' : 'Ready video post karo.', sub: 'Sab checks pass. Post karna hai bas.', btn: 'Post karo', href: it ? `#/studio/${it.id}` : '#/studio', item: it };
  }
  if ((c.review_required ?? 0) > 0) {
    const it = q[0];
    return { eyebrow: 'Review zaruri', headline: it ? shorten(it.title) + ' review karo.' : `${c.review_required} video${c.review_required > 1 ? 's' : ''} review karo.`, sub: it?.state_reason ?? 'Check karo, approve karo.', btn: 'Review karo', href: it ? `#/studio/${it.id}` : '#/studio', item: it };
  }
  if ((c.rendered ?? 0) > 0) {
    const it = ip.find((x) => x.state === 'rendered') ?? q.find((x) => x.state === 'rendered');
    return { eyebrow: 'Render ready', headline: 'Video render ho gaya — dekhlo.', sub: 'QC aur approval karo.', btn: 'Dekho', href: it ? `#/studio/${it.id}` : '#/studio', item: it };
  }
  const inProd = (c.scripted ?? 0) + (c.researched ?? 0) + (c.idea ?? 0);
  if (inProd > 0 && ip[0]) {
    const it = ip[0];
    const verbs = { scripted: 'Script ready — record karo ya edit karo.', researched: 'Research done — script likhna hai.', idea: 'Idea hai — research karo.' };
    return { eyebrow: 'Chal raha hai', headline: shorten(it.title), sub: verbs[it.state] ?? 'Next step pe jao.', btn: 'Kaam karo', href: `#/studio/${it.id}`, item: it };
  }
  return { eyebrow: 'Shuru karo', headline: 'Pehla video banao.', sub: 'Research karo, topic chuno, video banao.', btn: 'Ideas dekho', href: '#/research', item: null };
}

/** Map a state → which track bucket (0-4). */
function trackBucket(s) {
  if (['approved', 'scheduled', 'published', 'uploading', 'uploaded_unlisted', 'uploaded_private', 'processing_remote', 'scheduled_remote'].includes(s)) return 4;
  if (['review_required', 'rendered'].includes(s)) return 3;
  if (s === 'scripted') return 2;
  if (s === 'researched') return 1;
  return 0;
}

export async function render(el) {
  async function load() {
    // Meri videos is extra: if it fails, the rest of Home still shows.
    const [o, mine, brief] = await Promise.all([api('GET', '/api/overview'), api('GET', '/api/my-videos').catch(() => null), api('GET', '/api/brief').catch(() => null)]);
    const ns = heroStep(o);
    const c = o.counts ?? {};

    // Running list (review queue + in-progress, deduped)
    const seen = new Set();
    const running = [...(o.reviewQueue ?? []), ...(o.inProgress ?? [])].filter((x) => {
      if (seen.has(x.id)) return false;
      seen.add(x.id);
      return true;
    });

    // Fetch cover URLs for top items that likely have renders
    const covers = {};
    await Promise.allSettled(
      running.filter((x) => ['review_required', 'rendered', 'approved'].includes(x.state)).slice(0, 6)
        .map(async (x) => {
          try {
            const d = await api('GET', `/api/content/${x.id}`);
            if (d.urls?.cover) covers[x.id] = d.urls.cover;
            else if (d.urls?.scenes?.[0]) covers[x.id] = d.urls.scenes[0];
          } catch { /* cosmetic */ }
        })
    );

    const today = new Date().toLocaleDateString('en-IN', { timeZone: state.tz || 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' });

    // Hero thumbnail — pre-compute so no IIFE in template
    // All styles via CSS classes (CSP blocks inline style="...")
    const heroItem = ns.item ?? running.find((x) => covers[x.id]) ?? running[0];
    const heroThumb = heroItem
      ? html`<div class="hero-thumb-inner">
          ${covers[heroItem.id]
            ? html`<img src="${covers[heroItem.id]}" alt="" class="vc-img-cover">`
            : html`<div class="hero-thumb-placeholder">&#9654;</div>`}
          <span class="hero-thumb-badge">${stateHint(heroItem.state)}</span>
        </div>`
      : html`<div class="hero-thumb-empty">&#9654;</div>`;

    // 5-step track buckets
    // numbers only: these go into a raw() block below (never trust API data as HTML)
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const buckets = [
      num(c.idea) + num(c.researched),          // Script
      num(c.scripted),                          // Record
      num(c.scripted),                          // Edit (also scripted)
      num(c.rendered) + num(c.review_required), // Review
      num(c.approved) + num(c.scheduled),       // Post
    ];
    const nowIdx = buckets.reduceRight((f, v, i) => (f === -1 && v > 0 ? i : f), -1);

    // Running video cards
    const cardHtml = running.length
      ? html`<div class="grid g4 vid-grid">${running.slice(0, 8).map((x, i) => html`
          <div class="vid-card">
            <div class="vc-img">
              <a href="#/studio/${x.id}" class="vc-img-link" tabindex="-1" aria-hidden="true">
              ${covers[x.id]
                ? html`<img src="${covers[x.id]}" alt="" loading="lazy" class="vc-img-cover">`
                : html`<div class="vc-placeholder">&#9654;</div>`}
              </a>
              <span class="vc-no">${i + 1}</span>
            </div>
            <div class="vc-st ${stateClass(x.state)}">${stateHint(x.state)}</div>
            <div class="vc-t"><a href="#/studio/${x.id}" class="vc-link">${x.title}</a></div>
            <div class="small muted">${ago(x.updated_at)}</div>
          </div>`)}
        </div>`
      : html`<div class="empty">Koi video chal nahi raha. <a href="#/studio">Studio</a> mein jaao ya <a href="#/research">Ideas</a> se shuru karo.</div>`;

    mount(el, html`
      <div class="home-wrap">

        <!-- Hero: headline + thumbnail (2-column on desktop) -->
        <div class="hero-row">
          <div class="hero-text">
            <div class="home-eyebrow">${ns.eyebrow} &middot; ${today}</div>
            <h1 class="home-h1">${ns.headline}</h1>
            <p class="home-sub">${ns.sub}</p>
            <div class="home-cta-row">
              <a class="btn-cta" href="${ns.href}">${ns.btn} &rarr;</a>
              <a class="btn-cta-ghost" href="#/overview">Full overview</a>
            </div>
          </div>
          <div class="hero-thumb-wrap">${heroThumb}</div>
        </div>

        <!-- 5-step track -->
        <div class="prod-track">
          ${raw(STEPS.map((s, i) => {
            const cls = i < nowIdx ? 'done' : i === nowIdx ? 'now' : '';
            const n = buckets[i];
            const tbadge = n ? `<span class="track-badge">${n}</span>` : '';
            return `<div class="${cls}"><small>0${i + 1}</small>${s}${tbadge}</div>`;
          }).join(''))}
        </div>

        <!-- Aaj ka plan: the morning brief (src/planning/brief.js) -->
        ${briefSection(brief)}

        <!-- Meri videos: posted or recorded, from the my-videos folder -->
        ${myVideosSection(mine)}

        <!-- Running videos -->
        <div class="home-vids-header">
          <h3 class="home-section-title">Chal rahe videos</h3>
          <a href="#/studio" class="home-see-all">Sab dekho &rarr;</a>
        </div>
        ${cardHtml}

        ${!running.length ? html`<div class="alert info home-no-videos-alert">
          <div><strong>Pehla video banane ka time!</strong><p class="muted-p">Research mein jaao, ek topic chuno, phir script banao.</p></div>
          <a class="btn-cta" href="#/research">Ideas dekho &rarr;</a>
        </div>` : ''}

        <!-- Quick links -->
        <div class="home-quicklinks">
          <a class="btn" href="#/studio">Videos</a>
          <a class="btn" href="#/research">Ideas</a>
          <a class="btn" href="#/analytics">Results &amp; Reports</a>
          <a class="btn" href="#/calendar">Calendar</a>
          <a class="btn" href="#/publishing">Publishing</a>
          <a class="btn" href="#/operations">Operations</a>
        </div>
      </div>
    `);
    wireMyVideos(el, mine);
  }

  await load();
  // One load at a time: a slow one (a new video's frame) must not be overwritten by the next tick.
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    load().catch(() => {}).finally(() => { busy = false; });
  }, 30_000);
  return { destroy: () => clearInterval(timer) };
}
