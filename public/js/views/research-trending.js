// Ideas → "Abhi trending" (19 Oct): what is trending now in what the channel covers, from three free signals, each
// item saying why it trends — Google searches in India (with the volume), Google News India's top tech stories (its
// rank, how many sites carry each), and YouTube India's most popular Science & Technology videos (rank, views an
// hour). A trend that matches a researched topic can become a video or an AI & Tech News post at once; one that does
// not is researched first ("URL add karo" with its outlet filled in), so no fact reaches a video unsourced.
// Google's feeds are read as a personal feed reader would: headlines and links only, each opening the outlet's page.
import { api, act, html, mount, toast, ago } from '../lib.js';
import { tierOfUrl } from '../picks.js';

const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString('en-IN') : '—');
// A Google News link opens the story through a script page, so the app cannot read the article from it.
const GNEWS_HINT = 'Google News links cannot be read directly by the app. Open the story via "Story ↗", then copy the real URL from the browser address bar and paste it here.';

/** Actions for an item: its topic → video or post; else a way to research it (`research`: "signal:index"). */
function actions(item, { research = null, idea = null } = {}) {
  if (item.topicId) {
    return html`<button class="btn sm primary" type="button" data-produce="${item.topicId}">Make video →</button>
      <button class="btn sm" type="button" data-post="${item.topicId}" title="AI &amp; Tech News post (Posts)">Make post</button>`;
  }
  if (research !== null) return html`<button class="btn sm" type="button" data-research="${research}" title="Research this story as a source and turn it into a topic">Research</button>`;
  if (idea !== null) return html`<button class="btn sm" type="button" data-idea="${idea}">Idea from this</button>`; // R4-W1: simple English
  return '';
}

const newsLink = (url) => (url ? html`<a class="btn sm ghost" href="${url}" target="_blank" rel="noopener noreferrer">Read the story ↗</a>` : ''); // R4-W1: simple English
const what = (scope) => (scope === 'ai' ? 'AI' : 'AI/tech');

function googleCol(g, scope) {
  if (!g.ok && g.error) return html`<p class="small muted">Google Trends could not load: ${g.error}</p>`;
  if (!g.items.length) return html`<p class="small muted">No ${what(scope)} searches trending on Google India right now.</p>`;
  return html`${g.items.map((t, i) => html`<div class="trend-item">
    <div class="trend-top"><strong>${t.query}</strong>${t.trafficLabel ? html`<span class="badge warn">${t.trafficLabel} searches</span>` : ''}</div>
    <p class="small muted">${t.startedAt ? ago(t.startedAt) : ''}${t.news[0] ? ` · ${t.news[0].source}: ${t.news[0].title}` : ''}</p>
    <div class="row">${actions(t, { research: t.news[0] ? `google:${i}` : null })}${newsLink(t.news[0]?.url)}</div>
  </div>`)}`;
}

function gnewsCol(n, scope) {
  if (!n.ok && n.error) return html`<p class="small muted">Google News could not load: ${n.error}</p>`;
  if (!n.items.length) return html`<p class="small muted">No ${what(scope)} stories in Google News India top tech right now.</p>`;
  return html`${n.items.map((s, i) => html`<div class="trend-item">
    <div class="trend-top"><span class="trend-rank">#${s.rank}</span><strong>${s.title}</strong>${s.sites > 1 ? html`<span class="badge info" title="${(s.outlets ?? []).join(', ')}">${s.sites} sites</span>` : ''}</div>
    <p class="small muted">${s.publishedAt ? `${ago(s.publishedAt)} · ` : ''}${(s.outlets ?? []).length ? s.outlets.slice(0, 3).join(', ') : (s.source ?? '')}</p>
    <div class="row">${actions(s, { research: `gnews:${i}` })}${newsLink(s.url)}</div>
  </div>`)}`;
}

function youtubeCol(y) {
  if (y.skipped) return html`<p class="small muted">No YouTube key set (Settings → Secrets): YouTube trends are off.</p>`;
  if (!y.ok && y.error) return html`<p class="small muted">YouTube could not load: ${y.error}</p>`;
  if (!y.items.length) return html`<p class="small muted">Nothing found right now.</p>`;
  return html`${y.items.map((v, i) => html`<div class="trend-item">
    <div class="trend-top"><span class="trend-rank">#${v.rank}</span><strong>${v.title}</strong></div>
    <p class="small muted">${v.channel} · ${fmt(v.views)} views${v.perHour ? ` · ${fmt(v.perHour)}/ghanta` : ''}</p>
    <div class="row">${actions(v, { idea: i })}<a class="btn sm ghost" href="${v.url}" target="_blank" rel="noopener noreferrer">Watch ↗</a></div>
  </div>`)}`;
}

/**
 * What "Research karo" fills into "URL add karo": a Google trend's own news link, or a Google News story's outlet (its
 * link is for him to paste). `tierFor`: the form sets the tier from the link, until he picks one himself.
 */
function researchPrefill(t, key) {
  const [signal, index] = String(key).split(':');
  if (signal === 'google') {
    const n = t.google.items[Number(index)]?.news?.[0];
    return n ? { url: n.url, publisher: n.source, trust_tier: tierOfUrl(n.url), is_vendor: false, tierFor: tierOfUrl } : null;
  }
  const s = signal === 'gnews' ? t.gnews.items[Number(index)] : null;
  return s ? { url: '', publisher: s.source ?? '', trust_tier: 'community', is_vendor: false, hint: GNEWS_HINT, tierFor: tierOfUrl } : null;
}

/**
 * The section into `el`. hooks: { addUrl(done, prefill), addTopic(done, prefill), reload() } from the Ideas page.
 */
export async function mountTrending(el, hooks) {
  const t = await api('GET', '/api/research/trending');
  const when = t.fetchedAt ? `Updated ${ago(t.fetchedAt)}` : 'Not checked yet — press Refresh';
  mount(el, html`
    <div class="trend-head">
      <h2>Trending now 🔥</h2>
      <div class="trend-meta"><span class="small muted">${when} · ${t.scope === 'ai' ? 'AI only' : 'AI + tech'}</span><button class="btn sm" type="button" data-trend-refresh>Refresh</button></div>
    </div>
    <div class="trend-cols">
      <div class="trend-col"><h3>🔍 Google pe search · India</h3>${googleCol(t.google, t.scope)}</div>
      <div class="trend-col"><h3>📰 Google News · India tech</h3>${gnewsCol(t.gnews, t.scope)}</div>
      <div class="trend-col"><h3>▶ YouTube India · Science &amp; Tech</h3>${youtubeCol(t.youtube)}</div>
    </div>`);
  const again = () => mountTrending(el, hooks).catch((e) => mount(el, html`<div class="alert danger">${e.message}</div>`));

  el.querySelector('[data-trend-refresh]').onclick = (e) => act(e.currentTarget, async () => {
    const before = t.fetchedAt;
    await api('POST', '/api/research/trending/refresh');
    // The check takes a few seconds: look again until the snapshot is newer (at most a minute).
    for (let i = 0; i < 15; i += 1) {
      await new Promise((r) => setTimeout(r, 4000));
      const now = await api('GET', '/api/research/trending');
      if (now.fetchedAt && now.fetchedAt !== before) break;
    }
    await again();
    hooks.reload();
  }, 'Trends dekh liye');
  el.querySelectorAll('[data-produce]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      const r = await api('POST', `/api/topics/${b.dataset.produce}/produce`);
      location.hash = `#/studio/${r.item.id}`;
    });
  });
  el.querySelectorAll('[data-post]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('POST', '/api/image-posts', { kind: 'news', topicId: b.dataset.post });
      toast('Creating post (takes a minute) — will appear in Posts');
      location.hash = '#/posts';
    });
  });
  el.querySelectorAll('[data-research]').forEach((b) => {
    b.onclick = () => {
      const prefill = researchPrefill(t, b.dataset.research);
      if (prefill) hooks.addUrl(() => { again(); hooks.reload(); }, prefill);
    };
  });
  el.querySelectorAll('[data-idea]').forEach((b) => {
    b.onclick = () => {
      const v = t.youtube.items[Number(b.dataset.idea)];
      if (v) hooks.addTopic(() => hooks.reload(), { title: v.title.slice(0, 120), kind: 'time_sensitive' });
    };
  });
}
