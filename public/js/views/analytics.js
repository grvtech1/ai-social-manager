import { api, act, ago, html, mount, badge, fmtDate, num, money, tabs, modal, field, readForm, toast } from '../lib.js';
import { barChart, lineChart } from '../charts.js';
import { render as renderLearning } from './learning.js';

const pct = (v) => (Number.isFinite(v) ? `${v.toFixed(1)}%` : '—');
// "Why views?" cells: a number the platform did not give is a dash, never a guess.
const pctOr = (v) => (Number.isFinite(v) ? `${Math.round(v)}%` : '—');
const secondsOr = (v) => (Number.isFinite(v) ? `${v.toFixed(1)} s` : '—');
const countOr = (v) => (Number.isFinite(v) ? num(v) : '—');

export async function render(el, rest = [], params = {}) {
  // C10: outer Numbers / Learning tabs. #/learning redirects here with ?tab=learning.
  mount(el, html`<div class="view-head"><div><h1>Stats</h1><p class="muted">Raw observations are stored separately from calculated metrics. YouTube, Instagram and Facebook define "views" differently, so they are never added together or compared directly. Missing metrics are shown as unavailable — never estimated.</p></div></div><div class="tabs" id="a-outer-tabs"></div><div id="a-numbers"><div class="tabs" id="a-tabs"></div><div id="a-body"></div></div><div id="a-learning" hidden></div>`);
  const body = el.querySelector('#a-body');
  let summary = null;
  const views = {
    // Check-ins after a manual post: type what YouTube Studio / Instagram Insights show.
    async due() {
      const due = await api('GET', '/api/analytics/due');
      if (!due.length) {
        mount(body, html`<div class="alert info"><span>No numbers due. After you post, record the link in the Studio ("Record manual post"); the app then asks here for the numbers at 24 h, 72 h and 7 days.</span></div>`);
        return;
      }
      const label = (d, m) => d.fields.find((f) => (f.metric ?? f.key) === m)?.label ?? m;
      mount(body, html`<p class="small muted">Open each post's analytics (YouTube Studio → Analytics, or Instagram → Insights) and type what it shows. Leave a box empty when the platform does not show it; nothing is estimated.</p>
        ${due.map((d, i) => html`<form class="card" data-due="${i}"><div class="spread"><strong>${d.title}</strong><span class="badge">${d.platform} · ${d.label} check-in · posted ${d.ageHours} h ago</span></div>
          <p class="small"><a href="${d.url}" target="_blank" rel="noopener">Open the post</a> · still needed: ${d.missing.map((m) => label(d, m)).join(', ')}</p>
          <div class="grid g4">${d.fields.map((f) => field({ label: f.label, name: f.key, type: 'number', attrs: f.integer ? 'min="0" step="1"' : 'min="0" step="any"' }))}</div>
          <button class="btn primary" type="submit">Save ${d.label} numbers</button></form>`)}`);
      body.querySelectorAll('[data-due]').forEach((form) => form.addEventListener('submit', (e) => {
        e.preventDefault();
        const d = due[Number(form.dataset.due)];
        act(form.querySelector('button[type=submit]'), async () => {
          const values = Object.fromEntries(d.fields.map((f) => [f.key, form.querySelector(`[name="${f.key}"]`).value]));
          const r = await api('POST', `/api/posts/${d.postId}/numbers`, { label: d.label, values });
          toast(`Saved ${r.saved} number${r.saved === 1 ? '' : 's'} for the ${d.label} check-in`);
          await views.due();
        });
      }));
    },
    // "Why views?" (src/analytics/why-views.js): each video's opening, watch and reach next to his own middle values.
    async why() {
      const w = await api('GET', '/api/analytics/why-views');
      if (!w.videos.length) {
        mount(body, html`<div class="alert info"><span>No videos posted from the app yet. Each video's numbers will appear here after it is posted.</span></div>`);
        return;
      }
      // Format traffic split for one video's YouTube platform data.
      // Returns the top two sources with percentages, e.g. "Search 72% · Shorts 15%" (n=180)
      const fmtTraffic = (yt) => {
        const s = yt?.trafficSplit;
        if (!s || !s.total) return null;
        const labels = { SEARCH: 'Search', SHORTS_FEED: 'Shorts feed', WATCH: 'Watch page', BROWSE: 'Home/Feed', EMBEDDED: 'Embedded', NOTIFICATION: 'Notification', PROMOTED: 'Promoted', DIRECT: 'Direct' };
        const entries = Object.entries(s).filter(([k]) => k !== 'total').sort(([, a], [, b]) => b - a);
        const top = entries.slice(0, 2).map(([k, v]) => `${labels[k] ?? k} ${Math.round((v / s.total) * 100)}%`).join(' · ');
        return `${top} (n=${num(s.total)})`;
      };

      mount(body, html`
        <div class="card"><h2>Why did views drop?</h2>
          <p class="small muted">Compare posts on the same platform at similar ages. Use the opening signals and watch time alongside views and reach to decide what to test next.</p>
          <div class="table-wrap"><table><thead><tr><th>Video</th><th>Who speaks</th><th class="num">IG: 3-sec skip</th><th class="num">IG: avg watched</th><th class="num">YT: stayed</th><th class="num">Views YT / IG / FB</th><th>Signal</th></tr></thead><tbody>
            ${w.videos.map((v) => html`<tr>
              <td>${v.title}<div class="small muted">${v.publishedAt ? fmtDate(v.publishedAt, false) : ''}${v.durationS ? ` · ${Math.round(v.durationS)} s` : ''}</div>${fmtTraffic(v.platforms.youtube) ? html`<div class="small muted">YT traffic: ${fmtTraffic(v.platforms.youtube)}</div>` : ''}</td>
              <td>${w.speakers[v.speaker] ?? v.speaker}</td>
              <td class="num">${pctOr(v.platforms.instagram?.skip)}</td>
              <td class="num">${secondsOr(v.platforms.instagram?.avgS)}${Number.isFinite(v.platforms.instagram?.share) ? html`<div class="small muted">${pctOr(v.platforms.instagram.share * 100)} video</div>` : ''}</td>
              <td class="num">${pctOr(v.platforms.youtube?.stayed)}</td>
              <td class="num nowrap">${['youtube', 'instagram', 'facebook'].map((p) => countOr(v.platforms[p]?.views)).join(' / ')}</td>
              <td class="small">${v.verdict.text}</td>
            </tr>`)}
          </tbody></table></div>
          <p class="small muted">Your median: IG skip ${pctOr(w.median.igSkip)} · IG avg watched ${secondsOr(w.median.igAvgS)} · YT views ${countOr(w.median.ytViews)} · IG views ${countOr(w.median.igViews)}</p>
        </div>
        <div class="card"><h2>Who speaks: face vs AI voice</h2>
          <div class="table-wrap"><table><thead><tr><th>Who</th><th class="num">Videos</th><th class="num">IG skip (median)</th><th class="num">IG avg watched</th><th class="num">YT views</th><th class="num">IG views</th></tr></thead><tbody>
            ${w.bySpeaker.map((g) => html`<tr><td>${g.label}${g.early ? html` <span class="badge">early data</span>` : ''}</td><td class="num">${g.videos}</td><td class="num">${pctOr(g.igSkip)}</td><td class="num">${secondsOr(g.igAvgS)}</td><td class="num">${countOr(g.ytViews)}</td><td class="num">${countOr(g.igViews)}</td></tr>`)}
          </tbody></table></div>
          <p class="small muted">${w.bySpeaker.some((g) => g.early) ? `Groups with fewer than ${w.rules.minGroup} videos show an early estimate, not a final result. Keep making both types: the numbers will tell.` : 'Lower skip rate and more watched = better.'}</p>
        </div>
        <div class="card"><h2>What to do</h2><ul class="small">
          <li><strong>Opening:</strong> Put the most interesting thing in the first 1–2 seconds: a result, a surprise, or your face with a bold claim. Brand or model names can come later.</li>
          <li><strong>Middle:</strong> Every line should add something new. Lines that add nothing — cut them with AI Edit.</li>
          <li><strong>Comments:</strong> Put the comment keyword on screen in the first 5 seconds, and reply to every comment in the first hour.</li>
        </ul></div>`);
    },
    async overview() {
      const [sum, eff] = await Promise.all([api('GET', '/api/analytics/summary'), api('GET', '/api/analytics/efficiency').catch(() => null)]);
      summary = sum;
      const s = summary;
      if (!s.posts.length) {
        mount(body, html`<div class="results-empty"><p class="results-empty-msg">No videos posted from the app yet. Videos you posted directly to YouTube Studio or Instagram have their numbers in the <strong>Published links</strong> tab.</p><div class="row"><button class="btn primary results-empty-cta" data-go-tab="links" type="button">Open Published links →</button><a class="btn" href="#/studio">Videos page</a></div></div>`);
        body.querySelector('[data-go-tab]').onclick = () => el.querySelector('#a-tabs [data-tab="links"]')?.click();
        return;
      }
      const withData = s.posts.filter((p) => Object.keys(p.raw).length);
      mount(body, html`
        <div class="grid g4">
          ${[['Published posts', s.posts.length], ['With metrics at ~72 h', withData.length], ['Running experiments', s.experiments.filter((e) => e.status === 'running').length], ['Publish success (30 d)', s.reliability.attempts30d ? `${s.reliability.succeeded}/${s.reliability.attempts30d}` : '—']].map(([l, v]) => html`<div class="card stat"><div class="label">${l}</div><div class="value">${v}</div></div>`)}
        </div>
        <p class="small muted">${s.note}</p>
        ${eff ? html`<div class="card"><h2>Time and money (last ${eff.days} days)</h2><div class="grid g4">${[['Approved videos', eff.approvedVideos], ['Avg minutes / video', eff.avgMinutesPerVideo ?? '—'], ['Spend', `${eff.costUsd.toFixed(2)}`], ['Cost / video', eff.costPerVideo === null ? '—' : `${eff.costPerVideo.toFixed(2)}`]].map(([l, v]) => html`<div class="stat"><div class="label">${l}</div><div class="value">${v}</div></div>`)}</div><p class="small">Minutes per 1k views — YouTube: ${eff.minutesPer1kViews.youtube ?? '—'} · Instagram: ${eff.minutesPer1kViews.instagram ?? '—'} <span class="muted">(${eff.timedVideos} of ${eff.approvedVideos} approvals had minutes entered; each platform's own view definition)</span></p></div>` : ''}
        ${withData.length ? '' : html`<div class="alert info"><span>No performance data yet. Publish (or record manual posts), connect accounts so snapshots are collected at 24 h / 72 h / 7 d, or import metrics by CSV.</span></div>`}
        ${viewsNowCard(s)}
        <div class="grid g2">
          ${['youtube', 'instagram'].map((pl) => html`<div class="card"><h2>${pl === 'youtube' ? 'YouTube' : 'Instagram'}: median avg % viewed by series (72 h)</h2><div id="chart-${pl}"></div>
            ${s.ranks[pl].note ? html`<p class="small muted">${s.ranks[pl].note}</p>` : html`<h3>Top</h3><ol class="small">${s.ranks[pl].top.map((p) => html`<li>${p.title} — ${pct(p.calc.avg_view_pct)}</li>`)}</ol><h3>Needs work</h3><ol class="small">${s.ranks[pl].bottom.map((p) => html`<li>${p.title} — ${pct(p.calc.avg_view_pct)}</li>`)}</ol>`}</div>`)}
        </div>
        <div class="card"><h2>Posts at ~72 h</h2>
          ${s.posts.length ? html`<div class="table-wrap"><table><thead><tr><th>Post</th><th>Platform</th><th>Series</th><th class="num">Duration</th><th class="num">Views*</th><th class="num">Views now</th><th class="num">Avg % viewed</th><th class="num">Shares / 1k</th><th class="num">Saves / 1k reach</th><th class="num">Follows / subs</th><th>Unavailable</th><th></th></tr></thead><tbody>
            ${s.posts.map((p) => html`<tr><td>${p.title}${p.sample ? html` <span class="badge info">sample</span>` : ''}<div class="help">${fmtDate(p.publishedAt)} · ${p.mode}</div></td><td>${p.platform}</td><td class="small">${p.series}</td><td class="num">${num(p.durationSeconds, 0)}s</td>
              <td class="num">${num(p.raw.views)}</td><td class="num">${p.latest ? html`${num(p.latest.value)}<div class="small muted">${ago(p.latest.at)}</div>` : '—'}</td><td class="num">${pct(p.calc.avg_view_pct)}</td><td class="num">${num(p.calc.shares_per_1k_views ?? p.calc.shares_per_1k_reach, 1)}</td><td class="num">${num(p.calc.saved_per_1k_reach, 1)}</td>
              <td class="num">${num(p.platform === 'youtube' ? p.calc.net_subscribers : p.raw.follows)}</td><td class="small">${p.unavailableCount ? html`<span class="badge warn">${p.unavailableCount}</span>` : '—'}</td><td><button class="btn sm ghost" data-post="${p.id}">Details</button></td></tr>`)}
          </tbody></table></div><p class="help">*Views use each platform's own definition (see Metric definitions).</p>` : html`<div class="empty">No published posts yet.</div>`}
        </div>
        <div class="grid g2">
          <div class="card"><h2>By hook angle</h2>${table(s.byHook)}</div>
          <div class="card"><h2>By duration</h2>${table(s.byDuration)}</div>
          <div class="card"><h2>By topic type</h2>${table(s.byTopic, 'Median views', num)}<p class="help">A group with under 5 posts says little.</p></div>
          <div class="card"><h2>By opening</h2>${table(s.byOpening, 'Skipped in the first 3 s', pct)}<p class="help">Lower is better. A group with under 5 posts says little.</p></div>
        </div>
        <div class="grid g2">
          <div class="card"><h2>Audience questions worth answering</h2>${s.audienceQuestions.length ? html`<ul>${s.audienceQuestions.map((q) => html`<li>${q.text} <span class="muted small">— ${q.author ?? 'viewer'} (${q.platform})</span></li>`)}</ul>` : html`<p class="muted small">None yet. Comments are fetched when enabled (Setup → Advanced) or imported in Community.</p>`}</div>
          <div class="card"><h2>Recommended next topics</h2><ul>${s.nextTopics.map((t) => html`<li>${t.title} <span class="badge">${t.pillar}</span> <span class="muted small">score ${t.score.toFixed(2)} · ${t.label.replace(/_/g, ' ')}</span></li>`)}</ul></div>
        </div>
        <div class="card"><h2>Costs and reliability</h2><p>AI/voice spend: ${money(s.costs.today)} today · ${money(s.costs.thisMonth)} this month. Publishing attempts (30 d): ${s.reliability.succeeded} ok, ${s.reliability.failed} failed. Failed jobs (7 d): ${s.reliability.failedJobs7d}.</p>
          ${s.costs.byProvider.length ? html`<table><thead><tr><th>Provider</th><th>Operation</th><th class="num">Calls</th><th class="num">USD</th></tr></thead><tbody>${s.costs.byProvider.map((c) => html`<tr><td>${c.provider}</td><td>${c.operation}</td><td class="num">${c.calls}</td><td class="num">${money(c.usd)}</td></tr>`)}</tbody></table>` : ''}</div>`);
      for (const pl of ['youtube', 'instagram']) {
        const rows = s.bySeries.filter((g) => g.group.startsWith(`${pl} ·`)).map((g) => ({ label: g.group.split(' · ')[1], value: g.median, note: `${g.n} post${g.n === 1 ? '' : 's'}` }));
        const box = body.querySelector(`#chart-${pl}`);
        if (rows.length) barChart(box, rows, { format: (v) => `${v.toFixed(0)}%`, max: 100 });
        else box.innerHTML = '<p class="muted small">No data yet.</p>';
      }
      body.querySelectorAll('[data-post]').forEach((b) => {
        b.onclick = () => postDetail(b.dataset.post, s.posts.find((p) => p.id === b.dataset.post));
      });
    },
    // Posts made outside the app: paste the link, the app follows the numbers.
    async links() {
      // The my-videos folder list is only for the Video file choice: Results still opens if it fails.
      const [list, mine, src] = await Promise.all([api('GET', '/api/tracked-links'), api('GET', '/api/my-videos').catch(() => null), api('GET', '/api/tracked-links/sources').catch(() => null)]);
      const files = (mine?.videos ?? []).map((v) => v.name);
      mount(body, html`
        <p class="small muted">Videos you made outside the app and posted yourself. Numbers refresh every morning at 07:00 (or with Refresh numbers): YouTube views, likes and comments from your Data API key; YouTube averages, Instagram and Facebook numbers when those accounts are connected in Publishing. Type only what no API gives (YouTube "stayed to watch") or what a disconnected account cannot fetch. These stay out of the learning, which needs the app's own scripts.</p>
        <div class="card"><h2>Track a published post</h2><form id="trk-add" class="grid g4">
          ${field({ label: 'Platform', name: 'platform', type: 'select', options: [{ value: 'youtube', label: 'YouTube' }, { value: 'instagram', label: 'Instagram' }, { value: 'facebook', label: 'Facebook (Reel link)' }] })}
          ${field({ label: 'Post link', name: 'url', type: 'url', help: 'Shorts, Studio or Reel link' })}
          ${field({ label: 'Title (optional)', name: 'title' })}
          ${field({ label: 'Posted on (optional)', name: 'publishedAt', type: 'date' })}
          <div><button class="btn primary" type="submit">Track</button></div></form></div>
        ${list.length ? html`<div class="card"><div class="spread"><h2>Tracked posts (${list.length})</h2><button class="btn sm" data-refresh type="button">Refresh numbers</button></div>
          ${src ? html`<p class="small">Auto-collected: ${src.youtubeKey ? '✓' : '✗'} YouTube views/likes (Data API key) · ${src.youtubeConnected ? '✓' : '✗'} YouTube avg % viewed, shares (channel connected) · ${src.instagramConnected ? '✓' : '✗'} Instagram views, reach, skip rate, saves (Instagram connected) · ${src.facebookConnected ? '✓' : '✗'} Facebook Reel plays, reach, watch time (Page connected). Connect the ones with ✗ in Publishing → Accounts, or type them in Numbers…. "Stayed to watch" must be typed from Studio.</p>` : ''}
          <div class="table-wrap"><table><thead><tr><th>Post</th><th>Platform</th><th class="num">Views</th><th class="num">Stayed / skip</th><th class="num">Avg watched</th><th class="num">Likes</th><th class="num">Shares</th><th class="num">Follows / subs</th><th>Updated</th><th></th></tr></thead><tbody>
            ${list.map((l) => html`<tr><td><a href="${l.url}" target="_blank" rel="noopener noreferrer">${l.title ?? l.remoteId}</a><div class="help">${l.publishedAt ? fmtDate(l.publishedAt, false) : 'date unknown'}${l.durationSeconds ? ` · ${num(l.durationSeconds, 0)} s` : ''}${l.unavailable.length ? html` · <span class="badge warn" title="${l.unavailable.map((u) => u.reason).join(' · ')}">check link</span>` : ''}${l.videoFile ? html` · 🎬 ${l.videoFile}${mine && !files.includes(l.videoFile) ? html` <span class="badge warn">file not in folder</span>` : ''}` : ''}</div></td>
              <td>${l.platform}</td><td class="num">${num(l.latest.views?.value)}</td><td class="num">${stayedOrSkip(l)}</td><td class="num">${avgWatched(l)}</td>
              <td class="num">${num(l.latest.likes?.value)}</td><td class="num">${num(l.latest.shares?.value)}</td><td class="num">${num((l.platform === 'youtube' ? l.latest.subscribersGained : l.latest.follows)?.value)}</td>
              <td class="small">${ago(l.updatedAt)}</td><td><button class="btn sm ghost" data-numbers="${l.id}" type="button">Numbers…</button></td></tr>`)}
          </tbody></table></div><p class="help">Views use each platform's own definition, so YouTube and Instagram are never added together.</p></div>` : html`<div class="empty">No tracked posts yet. Paste a Shorts or Reel link above.</div>`}`);
      body.querySelector('#trk-add').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/tracked-links', readForm(e.target));
          await views.links();
        }, 'Tracking it: YouTube counts arrive with the next refresh');
      };
      body.querySelector('[data-refresh]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
        await api('POST', '/api/tracked-links/refresh');
      }, 'Refresh queued: numbers update in about a minute (reload this tab)'));
      body.querySelectorAll('[data-numbers]').forEach((b) => {
        b.onclick = () => trackedNumbers(list.find((l) => l.id === b.dataset.numbers), () => views.links(), mine);
      });
    },
    async experiments() {
      const [list, live] = await Promise.all([api('GET', '/api/experiments'), api('GET', '/api/experiments/live').catch(() => [])]);
      mount(body, html`
        ${live.length ? html`<div class="card"><h2>Active experiments</h2>
          <p class="small muted">The app learns from every video. "Who speaks" and "topic" are read from each video automatically; the hook experiment assigns each new script to one side. Once one side is clearly better, the rule is applied only after your yes.</p>
          ${live.map((x) => html`<div class="live-exp">
            <div class="spread"><strong>${x.name}</strong><span class="badge">${x.source === 'detected' ? 'auto-detected' : 'per new script'}</span></div>
            <p class="small">${x.hypothesis}</p>
            ${x.lines.length ? html`<ul class="small">${x.lines.map((l) => html`<li>${l}</li>`)}</ul>` : html`<p class="small muted">No numbers yet for any video in this experiment (for the time window shown below).</p>`}
            <p class="small"><strong>${x.verdict}</strong></p>
            ${x.next ? html`<p class="small muted">Next new script: ${x.next}</p>` : ''}
            ${x.rules.filter((r) => r.status === 'candidate').map((r) => html`<div class="alert good"><span>Apply rule? <strong>${r.text}</strong></span><span class="row"><button class="btn sm primary" type="button" data-rule-yes="${r.key}" data-rev="${r.rev ?? ''}">Yes</button><button class="btn sm" type="button" data-rule-no="${r.key}">No</button></span></div>`)}
            ${x.rules.filter((r) => r.status === 'confirmed').map((r) => html`<div class="alert info"><span>✓ Rule active: ${r.text}</span><button class="btn sm ghost" type="button" data-rule-no="${r.key}">Remove</button></div>`)}
            ${x.rules.filter((r) => r.status === 'refuted').map((r) => html`<p class="small muted">You declined: ${r.text} <button class="btn sm ghost" type="button" data-rule-yes="${r.key}" data-rev="${r.rev ?? ''}">Apply now</button></p>`)}
          </div>`)}
        </div>` : ''}
        <p class="small muted">One variable at a time, hypothesis written before the posts go out, compared within one platform at the same post age. A "directional" result is a lead to re-test, never a permanent rule.</p>
        ${list.filter((e) => !e.live).map((e) => html`<div class="card"><div class="spread"><div><strong>${e.name}</strong> ${badge(e.status)}<div class="small">${e.hypothesis}</div><div class="help">Variable: ${e.variable} · variants: ${e.variants.join(' vs ')} · metric: ${e.primary_metric} at ${e.compare_at_hours} h · min ${e.min_posts_per_arm} posts per variant</div></div><button class="btn sm" data-analyze="${e.id}">Analyse</button></div>
          ${e.result ? Object.entries(e.result.platforms).map(([pl, r]) => html`<div class="alert ${r.verdict.label === 'directional' ? 'good' : 'info'}"><span><strong>${pl}:</strong> ${r.verdict.text}<br><span class="small">${r.arms.map((a) => `${a.variant}: n=${a.n}, median ${a.median === null ? '—' : a.median.toFixed(2)}`).join(' · ')}</span><br><span class="help">Confounders: ${r.confounders.join(' ')}</span></span></div>`) : ''}
          ${e.result && !Object.keys(e.result.platforms).length ? html`<p class="small muted">No published posts in this experiment yet (analysed ${fmtDate(e.result.analyzedAt)}).</p>` : ''}</div>`)}
        <div class="card"><h2>New experiment</h2><form id="exp-form" class="grid g2">
          ${field({ label: 'Name', name: 'name' })}${field({ label: 'Variable (one only)', name: 'variable', type: 'select', options: ['hook_angle', 'duration', 'cta_type', 'posting_time', 'caption_density', 'opening_visual', 'demo_vs_explanation', 'narration_pace', 'title_style', 'series'] })}
          ${field({ label: 'Hypothesis (write it before posting)', name: 'hypothesis', type: 'textarea' })}${field({ label: 'Two variants (comma between them)', name: 'variants', attrs: 'data-type="csv"' })}
          ${field({ label: 'Primary metric', name: 'primary_metric', type: 'select', options: ['avg_view_pct', 'engaged_view_rate', 'shares_per_1k_views', 'shares_per_1k_reach', 'saved_per_1k_reach', 'follows_per_1k_reach', 'subs_per_1k_engaged', 'skip_rate'] })}
          ${field({ label: 'Compare at (hours after posting)', name: 'compare_at_hours', type: 'number', value: 72 })}${field({ label: 'Minimum posts per variant', name: 'min_posts_per_arm', type: 'number', value: 4 })}
          <div><button class="btn primary" type="submit">Create</button></div></form></div>`);
      body.querySelectorAll('[data-analyze]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/experiments/${b.dataset.analyze}/analyze`);
          await views.experiments();
        });
      });
      // His answer to a rule an experiment suggests: yes confirms it (rules.js); no, or remove, puts it aside.
      body.querySelectorAll('[data-rule-yes]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/learning/rules/${encodeURIComponent(b.dataset.ruleYes)}/confirm`, b.dataset.rev ? { seen: b.dataset.rev } : {})
            .catch(async (err) => { if (err.status === 409) await views.experiments(); throw err; });
          await views.experiments();
        }, 'Rule applied: next scripts and videos will follow it');
      });
      body.querySelectorAll('[data-rule-no]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/learning/rules/${encodeURIComponent(b.dataset.ruleNo)}/undo`);
          await views.experiments();
        }, 'Noted: this rule will not be applied');
      });
      body.querySelector('#exp-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/experiments', readForm(e.target));
          await views.experiments();
        }, 'Experiment created');
      };
    },
    async import() {
      const defs = await api('GET', '/api/analytics/definitions');
      mount(body, html`<div class="card"><h2>Import a YouTube Studio or Meta export (recommended)</h2>
        <p class="small">Upload the platform's own CSV, unchanged. <strong>YouTube:</strong> Studio → Analytics → Advanced mode → Content → Export current view → CSV. <strong>Instagram:</strong> Meta Business Suite → Insights → Content → Export data → CSV. Columns are matched automatically; videos the app did not make are skipped.</p>
        <form id="native-form" class="grid g3"><label class="field"><span>CSV file</span><input type="file" name="file" accept=".csv,text/csv" required></label>${field({ label: 'Platform', name: 'platform', type: 'select', value: '', options: [{ value: '', label: 'Detect automatically' }, { value: 'youtube', label: 'YouTube Studio' }, { value: 'instagram', label: 'Meta / Instagram' }] })}${field({ label: 'Numbers are as of', name: 'asOf', type: 'datetime-local', help: 'Empty = now. Use the end of the export’s date range.' })}<button class="btn primary" type="submit">Import export</button></form><div id="native-result"></div></div>
        <div class="card"><h2>Import metrics (simple CSV)</h2>
        <p class="small">For metrics the API cannot provide or accounts that are not connected. Columns: <code>platform,post,metric,value,as_of</code> — <em>post</em> is the post URL or ID recorded in the app; <em>metric</em> must be one of the definitions below. Every row is validated; rejects are listed.</p>
        <form id="imp-form">${field({ label: 'CSV', name: 'csv', type: 'textarea', attrs: 'rows="8" placeholder="platform,post,metric,value,as_of&#10;youtube,https://www.youtube.com/shorts/abc123,views,1520,2026-10-05T18:00:00+05:30"' })}<button class="btn primary" type="submit">Import</button></form><div id="imp-result"></div></div>
        <div class="card"><h2>Metric definitions (from official docs)</h2><table><thead><tr><th>Platform</th><th>Metric</th><th>Definition</th><th>Unit</th></tr></thead><tbody>${defs.map((d) => html`<tr><td>${d.platform}</td><td><code>${d.metric}</code></td><td class="small">${d.definition} ${d.source_url ? html`<a href="${d.source_url}" target="_blank" rel="noopener noreferrer">docs</a>` : ''}</td><td>${d.unit}</td></tr>`)}</tbody></table></div>`);
      body.querySelector('#native-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          const f = e.target.file.files[0];
          const asOf = e.target.asOf.value ? new Date(e.target.asOf.value).toISOString() : null;
          const r = await api('POST', '/api/analytics/import-native', { csv: await f.text(), platform: e.target.platform.value || null, asOf });
          mount(body.querySelector('#native-result'), html`<div class="alert ${r.matchedPosts ? 'good' : 'warn'}"><span>${r.platform}: matched ${r.matchedPosts} post(s), stored ${r.observations} value(s); skipped ${r.skippedRows} row(s) (totals, or videos not made here).</span></div><p class="help">Used columns: ${r.recognisedColumns.join(', ')}${r.ignoredColumns.length ? ` · ignored: ${r.ignoredColumns.join(', ')}` : ''}</p>`);
        });
      };
      body.querySelector('#imp-form').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          const r = await api('POST', '/api/analytics/import', { csv: e.target.csv.value });
          mount(body.querySelector('#imp-result'), html`<div class="alert ${r.rejected ? 'warn' : 'good'}"><span>Imported ${r.imported} row(s); rejected ${r.rejected}.</span></div>${r.errors.map((x) => html`<div class="small">Line ${x.line}: ${x.error}</div>`)}`);
        });
      };
    },
  };
  // Open on the check-ins when some are waiting: those numbers are what the learning runs on.
  const waiting = await api('GET', '/api/analytics/due').then((d) => d.length).catch(() => 0);
  tabs(el.querySelector('#a-tabs'), [['due', waiting ? `Numbers due (${waiting})` : 'Numbers due'], ['why', 'Why views?'], ['overview', 'Dashboard'], ['links', 'Published links'], ['experiments', 'Experiments'], ['import', 'Import & definitions']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)), waiting ? 'due' : 'why');
  // Outer Numbers / Learning toggle. params.tab=learning arrives from the #/learning redirect.
  const initialOuter = params?.tab === 'learning' ? 'learning' : 'numbers';
  tabs(el.querySelector('#a-outer-tabs'), [['numbers', 'Numbers'], ['learning', 'Learning']], async (k) => {
    const numbersDiv = el.querySelector('#a-numbers');
    const learningDiv = el.querySelector('#a-learning');
    if (k === 'learning') {
      numbersDiv.hidden = true;
      learningDiv.hidden = false;
      await renderLearning(learningDiv).catch((e) => mount(learningDiv, html`<div class="alert danger">${e.message}</div>`));
    } else {
      numbersDiv.hidden = false;
      learningDiv.hidden = true;
    }
  }, initialOuter);
}

// YouTube Shorts: "stayed to watch" (higher is better); Instagram: skip rate (lower is better).
function stayedOrSkip(l) {
  if (l.platform === 'youtube') return l.latest.stayedToWatchPct ? `${num(l.latest.stayedToWatchPct.value, 1)}% stayed` : '—';
  return l.latest.reels_skip_rate ? `${num(l.latest.reels_skip_rate.value, 1)}% skip` : '—';
}

function avgWatched(l) {
  if (l.platform === 'youtube') {
    const pctViewed = l.latest.averageViewPercentage?.value;
    const secs = l.latest.averageViewDuration?.value;
    return pctViewed !== undefined ? pct(pctViewed) : secs !== undefined ? `${num(secs, 0)} s` : '—';
  }
  const ms = l.latest.ig_reels_avg_watch_time?.value;
  return ms !== undefined ? `${num(ms / 1000, 1)} s` : '—';
}

/** Type the numbers YouTube Studio / Instagram Insights show for one tracked post, or stop tracking it. */
function trackedNumbers(link, refresh, mine) {
  const names = (mine?.videos ?? []).map((v) => v.name);
  const options = [{ value: '', label: '— none —' }, ...names.map((n) => ({ value: n, label: n })), ...(link.videoFile && !names.includes(link.videoFile) ? [{ value: link.videoFile, label: `${link.videoFile} (not in folder)` }] : [])];
  const videoForm = mine ? html`<form id="trk-video" class="card"><h3>Video file (Home → Meri videos)</h3><div class="grid g2">${field({ label: 'Which video is this post?', name: 'file', type: 'select', value: link.videoFile ?? '', options, help: html`Files in <code>${mine.folder}</code>. YouTube and Instagram posts of the same video: pick the same file on both.` })}<div><button class="btn" type="submit">Save video</button></div></div></form>` : '';
  modal(`Numbers: ${link.title ?? link.remoteId}`, html`<p class="small"><a href="${link.url}" target="_blank" rel="noopener noreferrer">Open the post</a>, then its analytics (YouTube Studio → Analytics, or Instagram → Insights). Fill only what it shows; an empty box stays unknown.${link.platform === 'youtube' ? ' Views, likes and comments arrive every morning from your Data API key: type them only when no key is set.' : ''}</p>
    ${videoForm}
    <form id="trk-numbers"><div class="grid g4">${link.fields.map((f) => field({ label: f.label, name: f.key, type: 'number', attrs: `min="0" step="${f.integer ? 1 : 'any'}"${f.max ? ` max="${f.max}"` : ''}` }))}</div>
    <div class="spread"><button class="btn primary" type="submit">Save numbers</button><button class="btn sm ghost" data-remove type="button">Stop tracking this post</button></div></form>`.toString(), {
    onMount: (root, close) => {
      const vf = root.querySelector('#trk-video');
      if (vf) {
        vf.onsubmit = (e) => {
          e.preventDefault();
          act(e.submitter, async () => {
            await api('PUT', `/api/tracked-links/${link.id}/video`, { file: vf.querySelector('[name="file"]').value });
            close();
            await refresh();
          }, 'Saved: Home → Meri videos shows this post');
        };
      }
      root.querySelector('#trk-numbers').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          const values = Object.fromEntries(link.fields.map((f) => [f.key, e.target.querySelector(`[name="${f.key}"]`).value]));
          const r = await api('POST', `/api/tracked-links/${link.id}/numbers`, { values });
          close();
          await refresh();
          return r;
        }, (r) => `Saved ${r.saved} number${r.saved === 1 ? '' : 's'}`);
      };
      root.querySelector('[data-remove]').onclick = (e) => confirm('Stop tracking this post? Its numbers in the app are removed too (nothing changes on YouTube or Instagram).') && act(e.currentTarget, async () => {
        await api('DELETE', `/api/tracked-links/${link.id}`);
        close();
        await refresh();
      }, 'No longer tracked');
    },
  });
}

function table(groups, head = 'Median avg % viewed', show = pct) {
  return groups.length ? html`<table><thead><tr><th>Group</th><th class="num">Posts</th><th class="num">${head}</th></tr></thead><tbody>${groups.map((g) => html`<tr><td>${g.group}</td><td class="num">${g.n}</td><td class="num">${show(g.median)}</td></tr>`)}</tbody></table>` : html`<p class="muted small">No data yet.</p>`;
}

// Where viewers left, and maybe why (src/learning/retention-report.js): guesses to test, never causes.
function retentionHtml(r) {
  if (!r) return '';
  return html`<h3>Where viewers left, and maybe why</h3>
    ${r.hook ? html`<p class="small">${Math.round(r.hook.kept * 100)}% were still watching at ${r.hook.at} s (the hook)${r.hook.replays ? ': YouTube counts replays here, so its number passes 100%' : ''}.${Number.isFinite(r.views) ? ` From ${r.views} views.` : ''}</p>` : ''}
    ${r.drops.length ? html`<ul class="small">${r.drops.map((d) => html`<li>${d.guess}${d.near.length ? html`<br><span class="muted">On screen: ${d.near.map((e) => `${e.at} s ${e.label}`).join(' · ')}</span>` : ''}</li>`)}</ul>` : ''}
    ${r.rewatches.length ? html`<p class="small">Viewers went back to watch again at ${r.rewatches.map((w) => `${w.at} s`).join(', ')}: something there was worth a second look.</p>` : ''}
    ${r.notes.map((n) => html`<p class="small muted">${n}</p>`)}`;
}

/** "Views now" card: 3 platform tiles + latest-30-videos table (grouped by content). */
function viewsNowCard(s) {
  const LABELS = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
  const tiles = ['youtube', 'instagram', 'facebook'].map((pl) => {
    const vp = s.viewsByPlatform?.[pl] ?? { posts: 0, withViews: 0, median: null, lastCollectedAt: null, top: null, n: 0 };
    const label = LABELS[pl];
    if (!vp.posts) return html`<div class="card stat"><div class="label">${label}</div><div class="value">—</div><div class="small muted">No posts</div></div>`;
    if (!vp.withViews) return html`<div class="card stat"><div class="label">${label}</div><div class="value">—</div><div class="small muted">${vp.posts} post${vp.posts !== 1 ? 's' : ''} · no view data yet — connect the account in Publishing → Accounts</div></div>`;
    return html`<div class="card stat"><div class="label">${label}</div><div class="value">${num(vp.median)}</div><div class="small muted">${vp.withViews} of ${vp.posts} post${vp.posts !== 1 ? 's' : ''} · last ${ago(vp.lastCollectedAt)}</div>${vp.top ? html`<div class="small">Top: ${vp.top.title} (${num(vp.top.views)})</div>` : ''}</div>`;
  });
  const byContent = new Map();
  for (const p of s.posts) {
    if (!byContent.has(p.contentId)) byContent.set(p.contentId, { title: p.title, posts: {} });
    const bucket = byContent.get(p.contentId).posts;
    if (!bucket[p.platform]) bucket[p.platform] = p;   // s.posts is newest published first: a video published again shows its newest version
  }
  const rows = [...byContent.values()].slice(0, 30);
  return html`<div class="card"><h2>Views now</h2>
    <p class="small muted">Latest view count per post, regardless of age. Updated each time the platform API is polled.</p>
    <div class="grid g4">${tiles}</div>
    ${rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Video</th><th class="num">YouTube</th><th class="num">Instagram</th><th class="num">Facebook</th></tr></thead><tbody>
      ${rows.map((row) => html`<tr><td>${row.title}</td>${['youtube', 'instagram', 'facebook'].map((pl) => {
        const p = row.posts[pl];
        if (!p) return html`<td class="num muted small">—</td>`;
        if (!p.latest) return html`<td class="num" title="${p.unavailable?.[0]?.reason ?? 'no data yet'}">—</td>`;
        return html`<td class="num">${num(p.latest.value)}<div class="small muted">${ago(p.latest.at)}</div></td>`;
      })}</tr>`)}
    </tbody></table></div><p class="help">Latest 30 videos · views use each platform's own definition.</p>` : ''}
  </div>`;
}

async function postDetail(id, post) {
  const [obs, ret] = await Promise.all([api('GET', `/api/analytics/observations/${id}`), api('GET', `/api/analytics/posts/${id}/retention`)]);
  modal(`Metrics: ${post?.title ?? id}`, html`
    ${ret?.points?.length ? html`<h3>Audience retention (YouTube)</h3><div id="ret-chart"></div><p class="help">audienceWatchRatio by elapsed share of the video, collected ${fmtDate(ret.collectedAt)}.</p>${retentionHtml(ret.report)}` : html`<p class="small muted">Retention curve unavailable for this post.</p>`}
    <h3>Unavailable metrics</h3>${obs.unavailable.length ? html`<ul class="small">${obs.unavailable.map((u) => html`<li><code>${u.metric}</code>: ${u.reason}</li>`)}</ul>` : html`<p class="small muted">None recorded.</p>`}
    <h3>Raw observations</h3>${obs.raw.length ? html`<table><thead><tr><th>Metric</th><th class="num">Value</th><th class="num">Post age</th><th>Snapshot</th><th>Source</th><th>Collected</th></tr></thead><tbody>${obs.raw.map((o) => html`<tr><td><code>${o.metric}</code></td><td class="num">${num(o.value, 2)}</td><td class="num">${num(o.post_age_hours, 0)} h</td><td>${o.snapshot_label ?? ''}</td><td>${o.source}</td><td class="small">${fmtDate(o.collected_at)}</td></tr>`)}</tbody></table>` : html`<p class="small muted">No observations yet.</p>`}`.toString(), {
    onMount: (root) => {
      const box = root.querySelector('#ret-chart');
      if (box) lineChart(box, ret.points.map((p) => ({ x: p.ratio, y: p.audienceWatchRatio })), { yFormat: (y) => `${Math.round(y * 100)}%` });
    },
  });
}
