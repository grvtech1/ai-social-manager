/**
 * Home view — Design C "Bold Clean"
 * "Aaj ka kaam": single next step, 5-step track, Meri videos (data\uploads\my-videos), running video cards.
 * Uses /api/overview + /api/content/:id for cover URLs, and /api/my-videos for Meri videos.
 * NOTE: all layout via CSS classes — CSP style-src 'self' blocks inline style="...".
 */
import { api, act, html, raw, mount, badge, ago, state, toast } from '../lib.js';
import { myVideosSection, wireMyVideos } from './home-my-videos.js';
import { briefSection } from './home-brief.js';
import { HOME } from '../strings.js';
import { describeStatus } from '../status.js';
import { splitAlerts, attentionCard } from './overview.js'; // R4-W1 (Q1): the same problem list as Overview

const STEPS = ['Script', 'Record', 'Edit', 'Review', 'Post'];

function shorten(title, max = 44) {
  if (!title) return '';
  return title.length > max ? title.slice(0, max - 1) + '…' : title;
}

const stateHint = HOME.stateHint;

function stateClass(s) {
  if (['review_required', 'rendered'].includes(s)) return 'hot';
  if (['approved', 'scheduled', 'published'].includes(s)) return 'warn';
  return '';
}

/**
 * R4-W1 (Q1): the hero step plus the problems that must show ABOVE it (failed uploads or jobs, a paused worker,
 * an expired connection). `approved` = { id, title, state, warnings } of the ready video, see approvedVideo().
 */
export function heroStep(o, approved = null) {
  return { ...nextStep(o, approved), problems: splitAlerts(o).problems };
}

/**
 * R4-W1 (Q2): an approved video is in neither reviewQueue nor inProgress, so ask for it (both endpoints exist) to
 * link it and count its QC warnings. Returns null when it cannot be found: the hero then says nothing about checks.
 */
async function approvedVideo(o) {
  if (!(o.counts?.approved > 0)) return null;
  try {
    const [it] = await api('GET', '/api/content?state=approved');
    if (!it) return null;
    const d = await api('GET', `/api/content/${it.id}`).catch(() => null);
    const checks = d?.qc?.checks;
    return {
      id: it.id, title: it.title, state: 'approved',
      // R4-W1 review fix (F1): a red check approved with a reason keeps status 'fail'; it is accepted too, so it counts. Manual checks are always acknowledged: left out.
      warnings: Array.isArray(checks) ? checks.filter((x) => x.status === 'warn' || x.status === 'fail').length : null,
      cover: d?.urls?.cover ?? d?.urls?.scenes?.[0] ?? null,
    };
  } catch { return null; }
}

/** The most important next step for the Today's work hero panel. */
function nextStep(o, approved) {
  const c = o.counts ?? {};
  const q = o.reviewQueue ?? [];
  const ip = o.inProgress ?? [];

  if ((c.approved ?? 0) > 0) {
    const it = approved ?? q.find((x) => x.state === 'approved') ?? ip.find((x) => x.state === 'approved');
    return {
      eyebrow: HOME.nextStepApproved_eyebrow,
      headline: HOME.nextStepApproved_headline(it ? shorten(it.title) : null),
      sub: HOME.nextStepApproved_sub(it?.warnings),
      btn: HOME.nextStepApproved_btn,
      href: it ? `#/studio/${it.id}` : '#/studio',
      item: it,
    };
  }
  if ((c.review_required ?? 0) > 0) {
    const it = q[0];
    return {
      eyebrow: HOME.nextStepReview_eyebrow,
      headline: HOME.nextStepReview_headline(it ? shorten(it.title) : null, c.review_required),
      sub: it?.state_reason ?? HOME.nextStepReview_sub,
      btn: HOME.nextStepReview_btn,
      href: it ? `#/studio/${it.id}` : '#/studio',
      item: it,
    };
  }
  if ((c.rendered ?? 0) > 0) {
    const it = ip.find((x) => x.state === 'rendered') ?? q.find((x) => x.state === 'rendered');
    return {
      eyebrow: HOME.nextStepRendered_eyebrow,
      headline: HOME.nextStepRendered_headline,
      sub: HOME.nextStepRendered_sub,
      btn: HOME.nextStepRendered_btn,
      href: it ? `#/studio/${it.id}` : '#/studio',
      item: it,
    };
  }
  const inProd = (c.scripted ?? 0) + (c.researched ?? 0) + (c.idea ?? 0);
  if (inProd > 0 && ip[0]) {
    const it = ip[0];
    return {
      eyebrow: HOME.nextStepInProgress_eyebrow,
      headline: shorten(it.title),
      sub: HOME.nextStepInProgress_sub(it.state),
      btn: HOME.nextStepInProgress_btn,
      href: `#/studio/${it.id}`,
      item: it,
    };
  }
  return {
    eyebrow: HOME.nextStepStart_eyebrow,
    headline: HOME.nextStepStart_headline,
    sub: HOME.nextStepStart_sub,
    btn: HOME.nextStepStart_btn,
    href: HOME.nextStepStart_href,
    item: null,
  };
}

/** Map a state → which track bucket (0-4). */
function trackBucket(s) {
  if (['approved', 'scheduled', 'published', 'uploading', 'uploaded_unlisted', 'uploaded_private', 'processing_remote', 'scheduled_remote'].includes(s)) return 4;
  if (['review_required', 'rendered'].includes(s)) return 3;
  if (s === 'scripted') return 2;
  if (s === 'researched') return 1;
  return 0;
}

/** IST time from an ISO string, e.g. "14:30". Returns '' for falsy input. */
function toIST(iso) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/**
 * A compact health row: one chip per AI provider + one backup chip.
 * Returns an empty string when there is no data yet (no AI calls made, no backup run).
 */
// The AIs by the names he knows them (the main OpenAI-compatible one by the label he gave it in Setup → AI).
const AI_NAMES = Object.freeze({ anthropic: 'Claude', gemini: 'Gemini', github_models: 'GitHub Models', openrouter: 'OpenRouter (free)', groq: 'Groq (free)', cloudflare: 'Cloudflare (free)', agentrouter: 'AgentRouter (relay)' });
const aiName = (id) => (id === 'openai_compatible' ? state.settings?.ai?.openaiCompatible?.label || 'Main AI' : AI_NAMES[id] ?? id);

function healthRow(providers, lastBackup) {
  const chips = [];
  for (const p of (providers ?? [])) {
    const cls = p.status === 'ok' ? 'health-chip-ok' : (p.status === 'error' ? 'health-chip-error' : 'health-chip-warn');
    const name = aiName(p.name);
    const label = p.status === 'ok' ? `${name} ok`
      : p.status === 'quota' ? (p.until ? `${name}: free quota spent, resets ${toIST(p.until)} IST` : `${name}: free quota spent`)
      : p.status === 'no_credit' ? `${name}: no credit`
      : p.code === 'ai_rate_limited' ? `${name}: busy, tried again later`
      : `${name}: last call failed`;
    chips.push(html`<span class="health-chip ${cls}">${label}</span>`);
  }
  // A failed backup has its own banner with the reason; the chip only says it.
  if (lastBackup) {
    const cls = lastBackup.ok ? 'health-chip-ok' : 'health-chip-error';
    const label = lastBackup.ok ? (lastBackup.at ? `Backup ok ${toIST(lastBackup.at)} IST` : 'Backup ok') : 'Backup failed';
    chips.push(html`<span class="health-chip ${cls}">${label}</span>`);
  }
  if (!chips.length) return '';
  return html`<div class="health-row">${chips}</div>`;
}

/** Ready-to-record panel: scripted videos waiting for the owner's recording. */
function readyToRecordPanel(readyToRecord) {
  const r = readyToRecord ?? {};
  if (!r.count) return '';
  const items = (r.items ?? []).slice(0, 5);
  return html`<div class="ready-panel">
    <div class="ready-panel-head">
      <span class="ready-panel-title">&#127909; ${HOME.recordPanelTitle}</span>
      <span class="ready-panel-count">${HOME.recordPanelCount(r.count)}</span>
    </div>
    <ul class="ready-panel-list">${items.map((it) => html`
      <li class="ready-panel-item">
        <a href="#/studio/${it.id}">${it.title}</a>
        <span class="ready-panel-item-reason">${it.state_reason}</span>
      </li>`)}
    </ul>
    ${r.count > 5 ? html`<div class="small muted">…${HOME.recordPanelMore(r.count - 5)} (<a href="#/studio">${HOME.recordPanelSeeAll}</a>)</div>` : ''}
  </div>`;
}

/** Backup failed banner shown when lastBackup.ok === false. */
function backupFailedBanner(lastBackup) {
  if (!lastBackup || lastBackup.ok !== false) return '';
  return html`<div class="backup-failed-banner">
    <div>
      <strong>${HOME.backupFailed_heading}</strong>
      <p>${lastBackup.problem ?? 'Backup could not complete'} &mdash; <a href="#/operations">${HOME.backupFailed_link}</a>.</p>
    </div>
  </div>`;
}

export async function render(el) {
  async function load() {
    // Meri videos and health data are extra: if they fail, the rest of Home still shows.
    const [o, mine, brief, healthData, opsData] = await Promise.all([
      api('GET', '/api/overview'),
      api('GET', '/api/my-videos').catch(() => null),
      api('GET', '/api/brief').catch(() => null),
      api('GET', '/api/ai/health').catch(() => null),
      api('GET', '/api/ops').catch(() => null),
    ]);
    const ready = await approvedVideo(o); // R4-W1 (Q2)
    const ns = heroStep(o, ready);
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

    if (ready?.cover) covers[ready.id] = ready.cover; // R4-W1 (Q2): the ready video is the hero, so it gets its cover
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

    // Running video cards — C2 Slice 5: in-progress-grid class for phone capping; see-all link after 4th item
    const cardHtml = running.length
      ? html`<div class="grid g4 in-progress-grid vid-grid">${running.slice(0, 8).map((x, i) => html`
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
        </div>
        <a class="see-all-videos-link" href="#/studio">See all videos &rarr;</a>`
      : html`<div class="empty">${raw(HOME.noVideosRunningLinks('#/studio', '#/research'))}</div>`;

    mount(el, html`
      <div class="home-wrap">

        <!-- R4-W1 (Q1): problems first, above the hero -->
        ${ns.problems.length ? attentionCard(o) : ''}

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

        <!-- Health row: AI provider statuses + backup chip (empty = no AI calls yet) -->
        ${healthRow(healthData?.providers, opsData?.lastBackup)}

        <!-- Backup failed banner (separate from health row: shown even if health row is empty) -->
        ${backupFailedBanner(opsData?.lastBackup)}

        <!-- Ready to Record panel: scripted videos waiting for the owner's camera/voice -->
        ${readyToRecordPanel(o.readyToRecord)}

        <!-- 5-step track -->
        <div class="prod-track">
          ${raw(STEPS.map((s, i) => {
            const cls = i < nowIdx ? 'done' : i === nowIdx ? 'now' : '';
            const n = buckets[i];
            const tbadge = n ? `<span class="track-badge">${n}</span>` : '';
            return `<div class="${cls}"><small>0${i + 1}</small>${s}${tbadge}</div>`;
          }).join(''))}
        </div>

        <!-- Today's plan: the morning brief (src/planning/brief.js) -->
        ${briefSection(brief)}

        <!-- Meri videos: posted or recorded, from the my-videos folder -->
        ${myVideosSection(mine)}

        <!-- Running videos -->
        <div class="home-vids-header">
          <h3 class="home-section-title">${HOME.runningVideosHeading}</h3>
          <a href="#/studio" class="home-see-all">${HOME.seeAllVideos} &rarr;</a>
        </div>
        ${cardHtml}

        ${!running.length ? html`<div class="alert info home-no-videos-alert">
          <div><strong>${HOME.firstVideoAlert_heading}</strong><p class="muted-p">${HOME.firstVideoAlert_body}</p></div>
          <a class="btn-cta" href="#/research">${HOME.firstVideoAlert_btn} &rarr;</a>
        </div>` : ''}
        <!-- R4-W1 (Q5a): the footer chips are removed -->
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
