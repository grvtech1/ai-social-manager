import { api, act, html, mount, badge, fmtDate, modal, field, state } from '../lib.js';
import { plainError } from '../plain-errors.js'; // R4-W1 Q7

// An Instagram Trial Reel (Publish → Instagram: Trial Reel): who brings it to his followers.
const TRIAL_LABEL = Object.freeze({ MANUAL: 'Trial Reel · you share it with followers', SS_PERFORMANCE: 'Trial Reel · Instagram shares it if it does well' });
const trialOf = (p) => {
  try {
    const t = JSON.parse(p.options_json || '{}')?.trial;
    return Object.hasOwn(TRIAL_LABEL, t) ? t : null;
  } catch {
    return null;
  }
};

const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? u : null);
/** What happened to his chosen cover on a post (YouTube thumbnail, Facebook Reel cover). */
const coverText = (p) => (p.cover === 'set' ? `Cover: ${p.coverId ? `your cover ${p.coverId}` : 'your chosen cover'} ✓` : `Cover not on it: ${String(p.cover).replace(/^(failed|refused): /, '')}`);

export async function render(el) {
  async function load() {
    const [acc, posts, bundles] = await Promise.all([api('GET', '/api/accounts'), api('GET', '/api/posts'), api('GET', '/api/bundles').catch(() => [])]);
    const last = bundles[0]?.data;
    const yt = acc.youtube;
    const ig = acc.instagram;
    const fb = acc.facebook;
    mount(el, html`
      <div class="view-head"><div><h1>Accounts</h1><p class="muted">Official APIs only. Mode: <strong>${acc.mode.replace(/_/g, ' ')}</strong> (change in Setup → Publishing). Exports are never reported as publications.</p></div></div>
      ${acc.mode === 'export_only' ? html`<div class="alert info"><span>Export-only mode: approved videos are packaged for manual upload. Connect accounts below and switch the mode when you are ready to publish from the app.</span><a class="btn sm" href="#/setup">Change mode</a></div>` : ''}
      <div class="card">
        <div class="spread"><h2>Weekly bundle — schedule the week natively</h2><span class="badge info">free · works with the PC off</span></div>
        <p class="small">Every ${state.settings?.export.weeklyBundleDay ?? 'Sun'} at ${state.settings?.export.weeklyBundleTime ?? '19:00'} the app exports all approved, unposted videos into one folder with a dated <code>WEEK_PLAN.md</code>. Schedule each one in YouTube Studio and the Instagram app (both schedule for free), then import the links so analytics can follow them.</p>
        ${last ? html`<p class="small">Latest: <strong>${last.videos}</strong> video(s) for ${last.start} → ${last.end}${last.spare ? ` (${last.spare} spare)` : ''} · <code>${last.dir}</code>${last.problems?.length ? html`<span class="help">Not exported: ${last.problems.join('; ')}</span>` : ''}</p>` : html`<p class="small muted">No bundle yet.</p>`}
        <div class="row"><button class="btn primary" data-bundle type="button">Build this week's bundle now</button><button class="btn" data-urls type="button">Import posted links…</button></div>
      </div>
      <div class="grid g2">
        <div class="card">
          <div class="spread"><h2>YouTube Shorts</h2>${badge(yt.status)}</div>
          ${yt.account_name ? html`<p>Channel: <strong>${yt.account_name}</strong> · token until ${fmtDate(yt.token_expires_at)}</p>` : ''}
          ${yt.last_error ? html`<div class="alert warn"><span>${yt.last_error}</span></div>` : ''}
          <details class="reqs" ${yt.status === 'connected' ? '' : 'open'}><summary>Requirements</summary>
          <ul class="small">
            <li>${yt.clientConfigured ? '✓' : '✗'} Google Cloud OAuth client (type <em>Desktop app</em>) with YouTube Data API v3 + YouTube Analytics API enabled — paste ID & secret in Setup → Secrets.</li>
            <li>Loopback redirect used: <code>${yt.redirectUri}</code> (Desktop clients accept loopback addresses).</li>
            <li>Scopes requested: ${yt.requestedScopes.map((s) => s.split('/').pop()).join(', ')}.</li>
            <li>Google's videos.insert page (updated 8 Oct 2026) says uploads from unverified API projects are <strong>no longer restricted to private</strong>. The app still reads each upload's real status: if YouTube keeps one private, it is reported as "uploaded private", never as published.</li>
            <li>OAuth consent screen in "Testing": refresh tokens expire after 7 days — reconnect weekly or publish the consent screen.</li>
            <li>Check your project's current upload quota in Google Cloud; the app cannot infer your granted limits from a connected account.</li>
          </ul></details>
          <div class="row">${yt.status === 'connected' ? html`<button class="btn" data-disc="youtube">Disconnect & revoke</button>` : html`<button class="btn primary" data-conn="youtube" ${yt.clientConfigured ? '' : 'disabled'}>Connect YouTube</button>`}</div>
        </div>
        <div class="card">
          <div class="spread"><h2>Instagram Reels</h2>${badge(ig.status)}</div>
          ${ig.account_name ? html`<p>Account: <strong>@${ig.account_name}</strong> (${ig.details?.accountType ?? ''}) · token until ${fmtDate(ig.token_expires_at)}</p>` : ''}
          ${ig.last_error ? html`<div class="alert warn"><span>${ig.last_error}</span></div>` : ''}
          ${ig.details?.trialReelIneligible ? html`<div class="alert info"><span>Trial Reel is off: Instagram previously refused one video. When the account looks eligible again, press "Try Trial Reel again".</span><button class="btn sm" data-reset-trial type="button">Try Trial Reel again</button></div>` : ''}
          <details class="reqs" ${ig.status === 'connected' ? '' : 'open'}><summary>Requirements</summary>
          <ul class="small">
            <li>Instagram <strong>Professional</strong> account (Business or Creator). No Facebook Page needed with Instagram Login.</li>
            <li>${ig.appConfigured ? '✓' : '✗'} Meta app with "Instagram API with Instagram Login"; your Instagram account added as a tester/role on the app (Development mode works for your own account without App Review).</li>
            <li>Option A — OAuth: add <code>${ig.redirectUri}</code> as a valid OAuth redirect URI (Meta may require HTTPS; if it refuses, use option B).</li>
            <li>Option B — paste a long-lived token generated in the App Dashboard (stored encrypted, never shown again).</li>
            <li>Upload uses Meta's resumable upload (no public URL needed). Some accounts take a Reel only from a link ("video_url is required"): then the video goes once through the same temporary link as below, which ends when Instagram has it. Limit: 100 API posts per 24 h. Reels cannot be scheduled through the API, so this app publishes at the scheduled time — the PC must be on.</li>
            <li>${ig.tunnelHelper ? '✓' : '✗'} Image posts (carousels) and your chosen Reel cover: Instagram takes pictures only from a public link, so the app opens a free temporary Cloudflare link for that one step and closes it right after. ${ig.tunnelHelper ? 'The helper (cloudflared) is on this PC.' : html`One-time setup: run <code>scripts\\get-cloudflared.ps1</code> (no account, free).`}</li>
          </ul></details>
          <div class="row">${ig.status === 'connected' ? html`<button class="btn" data-disc="instagram">Disconnect</button>` : html`<button class="btn primary" data-conn="instagram" ${ig.appConfigured ? '' : 'disabled'}>Connect with Instagram login</button><button class="btn" data-igtoken>Paste a token</button>`}</div>
        </div>
        <div class="card">
          <div class="spread"><h2>Facebook Page</h2>${badge(fb.status)}</div>
          ${fb.account_name ? html`<p>Page: <strong>${fb.account_name}</strong>${safeUrl(fb.details?.link) ? html` · <a href="${fb.details.link}" target="_blank" rel="noopener noreferrer">open the Page</a>` : ''} · the Page token does not expire</p>` : ''}
          ${fb.last_error && fb.status !== 'connected' ? html`<div class="alert warn"><span>${fb.last_error}</span></div>` : ''}
          <details class="reqs" ${fb.status === 'connected' ? '' : 'open'}><summary>Requirements</summary>
          <ul class="small">
            <li>A Facebook <strong>Page</strong> (not your personal profile) where you are admin or editor. No Page yet: facebook.com/pages/create (free).</li>
            <li>The same Meta app with the use case <em>Manage everything on your Page</em>, permissions ${fb.requestedScopes.join(', ')}. Development mode works for your own Page without App Review.</li>
            <li>${fb.appConfigured ? '✓' : '✗'} Facebook <strong>app ID and app secret</strong> (Meta App Dashboard → App settings → Basic) in Setup → Secrets: used to turn your token into a Page token that does not expire.</li>
            <li>Connect: Graph API Explorer → your app → <em>Get User Access Token</em> with those permissions → allow your Page → copy → <strong>Paste a token</strong> here. With several Pages the app asks which one.</li>
            <li>Videos go as <strong>Facebook Reels</strong> (3–90 s) with the approved Instagram caption; image posts as one post with all the pictures, sent as files (no public link needed). Limit: 30 API Reels per 24 h.</li>
            <li>For videos, turn Facebook on in Setup → Publishing → Platforms: every video made for Instagram can then also go to the Page.</li>
          </ul></details>
          <div class="row">${fb.status === 'connected' ? html`<button class="btn" data-disc="facebook">Disconnect</button><button class="btn ghost" data-fbtoken type="button">Paste a new token</button>` : html`<button class="btn primary" data-fbtoken type="button" ${fb.appConfigured ? '' : 'disabled'}>Paste a token</button>`}</div>
        </div>
      </div>
      <div class="card"><h2>Posts</h2>
        ${posts.length ? html`<div class="table-wrap"><table><thead><tr><th>Content</th><th>Platform</th><th>State</th><th>When</th><th>Result</th><th></th></tr></thead><tbody>
          ${posts.map((p) => html`<tr><td><a href="#/studio/${p.content_id}">${p.title}</a><div class="help">${p.mode}${p.mode === 'manual' ? ' — reported by you' : ''}</div></td><td>${p.platform}${TRIAL_LABEL[trialOf(p)] ? html`<div class="help">${TRIAL_LABEL[trialOf(p)]}</div>` : ''}</td><td>${badge(p.state)}</td>
            <td class="small nowrap">${p.published_at ? `published ${fmtDate(p.published_at)}` : `planned ${fmtDate(p.scheduled_at)}`}</td>
            <td class="small">${p.remote_url ? html`<a href="${p.remote_url}" target="_blank" rel="noopener noreferrer">${p.remote_url}</a>` : ''}${p.cover ? html`<div class="help">${coverText(p)}</div>` : ''}${(() => { // R4-W1 Q7: what happened · what to try · one button; the original text stays under "Technical detail"
              const pe = p.last_error ? plainError(p.last_error, { contentId: p.content_id }) : null;
              return pe
                ? html`<div><strong>${pe.what}</strong></div><div class="help">${pe.tryThis}</div>${pe.button ? html`<a class="btn sm" href="${pe.button.href}">${pe.button.label}</a>` : ''}<details><summary class="help">Technical detail</summary><div class="help">${p.last_error}</div>${p.recovery_hint ? html`<div class="help">${p.recovery_hint}</div>` : ''}</details>`
                : html`${p.last_error ? html`<div>${p.last_error}</div>` : ''}${p.recovery_hint ? html`<div class="help">${p.recovery_hint}</div>` : ''}`;
            })()}
              ${p.attemptsLog.length ? html`<details><summary>${p.attemptsLog.length} attempt(s)</summary>${p.attemptsLog.map((a) => html`<div class="help">#${a.attempt_no} ${fmtDate(a.started_at)} → ${a.outcome ?? 'running'} ${a.error ?? ''}</div>`)}</details>` : ''}</td>
            <td class="nowrap">${['failed', 'missed'].includes(p.state) || (p.needsManualCheck && !p.checking && !p.retryBlocked) ? html`<button class="btn sm" data-retry="${p.id}">Retry</button>` : ''}${p.needsManualCheck && !p.checking && p.retryBlocked ? html`<button class="btn sm" data-notmine="${p.id}">Not on my account</button>` : ''}${['scheduled', 'missed', 'failed', 'held_for_review'].includes(p.state) ? html`<button class="btn sm ghost" data-cancel="${p.id}">Cancel</button>` : ''}${(['needs_reconciliation', 'failed'].includes(p.state) || p.platform === 'youtube' && ['scheduled_remote', 'processing_remote', 'uploaded_private', 'uploaded_unlisted'].includes(p.state)) && p.mode !== 'manual' ? html`<button class="btn sm ghost" data-recon="${p.id}">Check platform</button>` : ''}${p.state === 'published' ? html`<button class="btn sm ghost" data-collect="${p.id}">Collect metrics</button>` : ''}${p.canApplyCover ? html`<button class="btn sm ghost" data-cover="${p.id}" title="Put the cover chosen in Studio on this posted video">Apply cover ${p.chosenCover.id}${p.cover === 'set' && p.coverId === p.chosenCover.id ? ' again' : ''}</button>` : ''}</td></tr>`)}
        </tbody></table></div>` : html`<div class="empty">No posts yet.</div>`}
      </div>`);

    el.querySelectorAll('[data-conn]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        const { authUrl } = await api('POST', `/api/accounts/${b.dataset.conn}/connect`);
        window.open(authUrl, '_blank', 'noopener');
      }, 'Finish signing in in the new tab, then come back and refresh.');
    });
    el.querySelectorAll('[data-disc]').forEach((b) => {
      b.onclick = () => confirm(`Disconnect ${b.dataset.disc}? Tokens are deleted from this PC.`) && act(b, async () => {
        await api('POST', `/api/accounts/${b.dataset.disc}/disconnect`);
        await load();
      }, 'Disconnected');
    });
    el.querySelector('[data-reset-trial]')?.addEventListener('click', (e) => act(e.target, async () => {
      await api('POST', '/api/accounts/instagram/reset-trial-ineligible');
      await load();
    }, 'Trial Reel reset — ready to try again'));
    el.querySelector('[data-igtoken]')?.addEventListener('click', () => {
      const close = modal('Paste an Instagram access token', html`<p class="small">Meta App Dashboard → your app → Instagram → API setup with Instagram login → Generate access token for your account. The token is encrypted with Windows DPAPI on this PC; it is never displayed again or written to logs.</p>${field({ label: 'Long-lived access token', name: 'token', type: 'password', attrs: 'autocomplete="off"' })}<button class="btn primary" data-go type="button">Connect</button>`.toString(), {
        onMount: (m) => {
          m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
            await api('POST', '/api/accounts/instagram/token', { token: m.querySelector('[name=token]').value });
            close();
            await load();
          }, 'Instagram connected');
        },
      });
    });
    el.querySelector('[data-fbtoken]')?.addEventListener('click', () => {
      const close = modal('Connect your Facebook Page', html`<p class="small">Graph API Explorer (developers.facebook.com/tools/explorer) → Meta App: your app → <em>Get User Access Token</em> → tick ${fb.requestedScopes.join(', ')} → Generate Access Token → allow your Page → copy the token. It goes to Facebook once to become a Page token that does not expire, is encrypted with Windows DPAPI on this PC, and is never shown again.</p>${field({ label: 'Access token', name: 'token', type: 'password', attrs: 'autocomplete="off"' })}<div data-pages></div><button class="btn primary" data-go type="button">Connect</button>`.toString(), {
        onMount: (m) => {
          m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
            const pageId = m.querySelector('[name=pageId]')?.value || null;
            try {
              await api('POST', '/api/accounts/facebook/token', { token: m.querySelector('[name=token]').value, pageId });
            } catch (err) {
              if (err.code !== 'choose_page') throw err;
              // Several Pages: he picks one (names only come back, never their tokens), then presses Connect again.
              mount(m.querySelector('[data-pages]'), html`${field({ label: 'Which Page should the app post to?', name: 'pageId', type: 'select', options: err.details.pages.map((p) => ({ value: p.id, label: p.canPost ? p.name : `${p.name} (you cannot post here)` })) })}`);
              return 'choose';
            }
            close();
            await load();
            return 'connected';
          }, (r) => (r === 'choose' ? 'Choose your Page, then press Connect again' : 'Facebook Page connected'));
        },
      });
    });
    el.querySelector('[data-bundle]').onclick = (e) => act(e.target, async () => {
      await api('POST', '/api/bundles/weekly');
    }, 'Building the bundle in the background — refresh in a minute (Operations shows progress).');
    el.querySelector('[data-urls]').onclick = () => {
      const close = modal('Import posted links', html`<p class="small">Fill <code>posted_urls.csv</code> from the bundle folder (one row per platform: the YouTube Shorts link and the Instagram Reel link), then choose it here. Each link is recorded as a manual post ("reported by you") and analytics starts tracking it.</p>
        <label class="field"><span>posted_urls.csv</span><input type="file" name="file" accept=".csv,text/csv"></label>
        ${field({ label: 'Or paste the CSV', name: 'csv', type: 'textarea', attrs: 'rows="5" placeholder="content_id,title,platform,url"' })}
        <button class="btn primary" data-go type="button">Import</button><div id="urls-result"></div>`.toString(), {
        onMount: (m) => {
          m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
            const f = m.querySelector('[name=file]').files[0];
            const csv = f ? await f.text() : m.querySelector('[name=csv]').value;
            const r = await api('POST', '/api/bundles/posted-urls', { csv });
            mount(m.querySelector('#urls-result'), html`<div class="alert ${r.errors.length ? 'warn' : 'good'}"><span>Recorded ${r.recorded} link(s); ${r.skipped} blank row(s) skipped.</span></div>${r.errors.map((x) => html`<div class="small">Line ${x.line}: ${x.error}</div>`)}`);
            if (r.recorded) {
              close();
              await load();
            }
          });
        },
      });
    };
    const post = (sel, path, msg, allowed = () => true, body = undefined) => el.querySelectorAll(`[${sel}]`).forEach((b) => {
      b.onclick = () => allowed(b.getAttribute(sel)) && act(b, async () => {
        await api('POST', path(encodeURIComponent(b.getAttribute(sel))), body);
        await load();
      }, msg);
    });
    // Retry on a post waiting for his check uploads again: he is told to look at the account first.
    const platformName = (p) => ({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' })[p.platform];
    const retryAllowed = (id) => {
      const p = posts.find((x) => x.id === id);
      return !p?.needsManualCheck || confirm(`Open your ${platformName(p)} account first and look. If the video is already there, Retry can create a second post. Retry now?`);
    };
    // "Not on my account" closes a waiting post that cannot be retried. Nothing is uploaded, but a later Publish can duplicate.
    const closeAllowed = (id) => confirm(`Open your ${platformName(posts.find((x) => x.id === id))} account first and look. If the video is already there and you publish again, a second post can be created. Close this post? Nothing is uploaded.`);
    post('data-notmine', (id) => `/api/posts/${id}/cancel`, 'Closed. Nothing was uploaded.', closeAllowed, { notOnAccount: true });
    post('data-retry', (id) => `/api/posts/${id}/retry`, 'Retry queued', retryAllowed);
    post('data-cancel', (id) => `/api/posts/${id}/cancel`, 'Cancelled');
    post('data-recon', (id) => `/api/posts/${id}/reconcile`, 'Checking the platform…');
    post('data-collect', (id) => `/api/posts/${id}/collect`, 'Collecting metrics…');
    // Apply cover: he sees the picture that will go on the live post, and the app checks it is still the chosen one.
    el.querySelectorAll('[data-cover]').forEach((b) => {
      b.onclick = () => {
        const p = posts.find((x) => x.id === b.dataset.cover);
        if (!p?.chosenCover) return;
        const where = { youtube: 'the YouTube video', facebook: 'the Facebook Reel' }[p.platform] ?? 'the video';
        const close = modal(`Put cover ${p.chosenCover.id} on ${where}?`, html`<p class="small">This is the cover chosen in Studio now. It goes on the live post right away.</p><img class="cover-confirm" src="${p.chosenCover.url}" alt="Cover ${p.chosenCover.id}"><div class="row"><button class="btn primary" data-go type="button">Apply this cover</button><button class="btn ghost" data-no type="button">Cancel</button></div>`.toString(), {
          onMount: (m) => {
            m.querySelector('[data-no]').onclick = () => close();
            m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
              await api('POST', `/api/posts/${encodeURIComponent(p.id)}/cover`, { cover: p.chosenCover.choice });
              close();
              await load();
            }, 'Your cover is on the video');
          },
        });
      };
    });
  }
  await load();
  return { destroy() {}, state };
}
