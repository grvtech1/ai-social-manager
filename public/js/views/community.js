import { api, act, html, mount, badge, fmtDate, tabs, field, readForm, modal, state } from '../lib.js';

const CAT_TONE = { question: 'info', correction: 'warn', spam: 'fail', sensitive: 'fail', praise: 'pass', other: '' };
// A DM's row in the log, toned like the rest of the app's badges.
const DM_TONE = { sent: 'pass', failed: 'fail', sending: 'running', skipped: '' };

export async function render(el) {
  mount(el, html`<div class="view-head"><div><h1>Community</h1><p class="muted">Replies are drafted for your approval, no arguing. The only messages sent by themselves are the Comment → DM ones of a video whose rule you switched on. Spam and sensitive comments are flagged for you. Questions can become topics; corrections are prepared for review.</p></div>
    <div class="row"><button class="btn" data-fetch>Fetch comments now</button><button class="btn" data-import>Paste comments</button></div></div>
    <div class="tabs" id="c-tabs"></div><div id="c-body"></div>`);
  const body = el.querySelector('#c-body');
  el.querySelector('[data-fetch]').onclick = (e) => act(e.target, () => api('POST', '/api/comments/fetch'), state.settings?.community.fetchComments ? 'Fetching…' : 'Comment fetching is off — enable it in Setup → Advanced → "Fetch comments twice a day" (needs the comments permission).');
  el.querySelector('[data-import]').onclick = () => {
    const close = modal('Paste comments', html`<p class="small">One comment per line, optionally "author: text". Use this when the API isn't connected.</p>${field({ label: 'Platform', name: 'platform', type: 'select', options: ['youtube', 'instagram'] })}${field({ label: 'Comments', name: 'text', type: 'textarea', attrs: 'rows="8"' })}<button class="btn primary" data-go type="button">Import</button>`.toString(), {
      onMount: (m) => {
        m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
          const r = await api('POST', '/api/comments/import', { platform: m.querySelector('[name=platform]').value, text: m.querySelector('[name=text]').value });
          close();
          views.comments();
          return r;
        }, (r) => `Imported ${r.added}`);
      },
    });
  };

  const views = {
    async comments() {
      const list = await api('GET', '/api/comments');
      mount(body, list.length ? html`${list.map((c) => html`<div class="card">
        <div class="spread"><div>${badge(CAT_TONE[c.category] ?? '', c.category)} ${badge(c.status)} <span class="muted small">${c.platform} · ${c.author ?? 'viewer'} · ${fmtDate(c.published_at ?? c.fetched_at)} · ${c.source.replace(/_/g, ' ')}</span></div>
          <div class="row">${c.category === 'question' ? html`<button class="btn sm" data-topic="${c.id}">Make a topic</button>` : ''}${c.category === 'correction' ? html`<button class="btn sm" data-correct="${c.id}">Open correction</button>` : ''}<button class="btn sm ghost" data-ignore="${c.id}">Ignore</button></div></div>
        <p>${c.text}</p>
        ${['spam', 'sensitive'].includes(c.category) ? html`<p class="small muted">Flagged — review it yourself in the platform app (hide, report or ignore). No reply is drafted.</p>` : html`
          <textarea data-draft="${c.id}" rows="2" placeholder="Draft a reply…">${c.draft_reply ?? ''}</textarea>
          <div class="row"><button class="btn sm" data-gen="${c.id}">Draft reply</button><button class="btn sm" data-approve="${c.id}">Approve draft</button>${c.status === 'approved' ? html`<button class="btn sm primary" data-send="${c.id}" ${c.source === 'api' ? '' : 'disabled'} title="${c.source === 'api' ? 'Send through the API' : 'Imported comments must be answered in the app'}">Send</button>` : ''}${c.status === 'sent' ? html`<span class="badge good">sent</span>` : ''}</div>`}
      </div>`)}` : html`<div class="empty">No comments yet.</div>`);
      const on = (attr, fn) => body.querySelectorAll(`[${attr}]`).forEach((b) => {
        b.onclick = () => act(b, () => fn(b.getAttribute(attr)).then(() => views.comments()));
      });
      on('data-gen', (id) => api('POST', `/api/comments/${id}/draft`));
      on('data-approve', (id) => api('PUT', `/api/comments/${id}`, { status: 'approved', draft_reply: body.querySelector(`[data-draft="${id}"]`).value }));
      on('data-send', (id) => api('POST', `/api/comments/${id}/send`));
      on('data-ignore', (id) => api('PUT', `/api/comments/${id}`, { status: 'ignored' }));
      on('data-topic', (id) => api('POST', `/api/comments/${id}/topic`));
      body.querySelectorAll('[data-correct]').forEach((b) => {
        b.onclick = () => openCorrection(list.find((c) => c.id === b.dataset.correct)?.text ?? '', () => views.corrections());
      });
    },
    async corrections() {
      const list = await api('GET', '/api/corrections');
      mount(body, html`<div class="row"><button class="btn primary" data-new>New correction</button></div>
        ${list.length ? list.map((c) => html`<div class="card"><div class="spread"><strong>${c.claim_text || 'Correction'}</strong>${badge(c.status === 'review_required' ? 'review_required' : c.status === 'applied' ? 'published' : 'cancelled', c.status.replace(/_/g, ' '))}</div>
          <p class="small">${c.reason}</p>
          <h3>Affected content</h3>${c.affected.length ? html`<ul>${c.affected.map((a) => html`<li><a href="#/studio/${a.contentId}">${a.title}</a> — ${a.posts.length ? a.posts.map((p) => html`<a href="${p.remote_url}" target="_blank" rel="noopener noreferrer">${p.platform}</a> `) : 'not published'}</li>`)}</ul>` : html`<p class="small muted">No content uses this claim.</p>`}
          <h3>Drafts (review before using)</h3><pre>${[`Pinned comment: ${c.draft.pinnedComment}`, `YouTube description: ${c.draft.youtubeDescriptionNote}`, `Instagram: ${c.draft.instagramCaptionNote}`, `Follow-up video: ${c.draft.followUpTopic}`, c.draft.unpublishAdvice ?? ''].filter(Boolean).join('\n\n')}</pre>
          <div class="row"><button class="btn sm" data-status="${c.id}" data-to="applied">Mark applied</button><button class="btn sm ghost" data-status="${c.id}" data-to="dismissed">Dismiss</button></div></div>`) : html`<div class="empty">No corrections.</div>`}`);
      body.querySelector('[data-new]').onclick = () => openCorrection('', () => views.corrections());
      body.querySelectorAll('[data-status]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          await api('POST', `/api/corrections/${b.dataset.status}/status`, { status: b.dataset.to });
          await views.corrections();
        });
      });
    },
    // Comment → DM: per video, the keyword(s) and his DM; nothing goes out until he switches a video's rule on.
    async dm() {
      const d = await api('GET', '/api/keyword-dm');
      const why = !d.globalEnabled ? 'Comment → DM is off: switch it on in Setup → Advanced. Nothing is sent until then.'
        : !d.connected ? 'Instagram is not connected: connect it on the Publishing page.'
          : !d.scope ? 'Instagram needs the comments permission: reconnect it on the Publishing page.' : null;
      mount(body, html`<p class="small muted">Instagram only (a Facebook Page needs a messaging permission this app does not have; YouTube has no DMs). One DM per comment, within 7 days of it; each person gets it once per video. Your message goes out exactly as you write it.</p>
        ${why ? html`<div class="alert warn">${why}</div>` : ''}
        ${d.videos.length ? d.videos.map(dmCard) : html`<div class="empty">No videos yet.</div>`}`);
      body.querySelectorAll('[data-dm-form]').forEach((form) => {
        form.onsubmit = (e) => {
          e.preventDefault();
          const f = readForm(form);
          act(e.submitter, async () => {
            const r = await api('PUT', `/api/content/${form.dataset.dmForm}/keyword-dm`, { keywords: String(f.keywords ?? '').split(',').map((k) => k.trim()).filter(Boolean), message: f.message, publicReply: f.publicReply, enabled: f.enabled === true, everyComment: f.everyComment === true });
            await views.dm();
            return r;
          }, (r) => (!r?.enabled ? 'Saved (off: nothing is sent)' : 'Saved and ON: the app checks Instagram for eligible comments. Use Check now to verify what Meta lets it read.'));
        };
      });
      body.querySelectorAll('[data-dm-check]').forEach((b) => {
        b.onclick = () => act(b, async () => {
          const r = await api('POST', `/api/content/${b.dataset.dmCheck}/keyword-dm/check`);
          const out = body.querySelector(`[data-dm-out="${b.dataset.dmCheck}"]`);
          // A check that could not read Instagram says so first: never "nobody new" after a failed read.
          const problems = r.problems?.length ? html`<div class="alert danger small"><span>Could not check: ${r.problems.map((p) => p.problem).join(' · ')}</span></div>` : '';
          mount(out, html`${problems}${r.skipped ? html`<p class="small">${r.skipped}</p>`
            : r.wouldSend?.length ? html`<p class="small">${r.wouldSend.length} would get the DM now:</p><ul class="small">${r.wouldSend.map((w) => html`<li>@${w.username}: ${w.text}</li>`)}</ul>`
              : r.problems?.length ? ''
                : html`<p class="small">${r.checkedPosts ? 'Nobody new to DM right now.' : 'No Instagram post of this video to check yet.'}</p>`}`);
          return r;
        });
      });
    },
  };
  tabs(el.querySelector('#c-tabs'), [['comments', 'Comments'], ['dm', 'Comment → DM'], ['corrections', 'Corrections']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)));
}

/** One video's Comment → DM rule: its form, its counts and its last DMs. */
function dmCard(v) {
  const r = v.rule;
  const keywords = r ? JSON.parse(r.keywords_json ?? '[]').join(', ') : '';
  const live = v.posts.length ? `On Instagram since ${fmtDate(v.posts[0].published_at, false)}` : 'Not on Instagram yet: the rule works once it is published there';
  const c = v.counts ?? {};
  return html`<div class="card">
    <div class="spread"><strong>${v.title}</strong><span class="muted small">${live}</span></div>
    ${r?.problem ? html`<div class="alert danger small">${r.problem}</div>` : ''}
    ${v.commentChecks?.map((check) => check.problem
      ? html`<div class="alert warn small">Last comment check (${fmtDate(check.at)}): ${check.problem}</div>`
      : html`<p class="small muted">Last comment check: ${fmtDate(check.at)} · ${check.commentsRead} comments readable. This does not confirm DM delivery.</p>`)}
    <form data-dm-form="${v.id}">
      ${field({ label: 'Every comment gets the DM (no keyword needed)', name: 'everyComment', type: 'checkbox', value: r?.every_comment === 1, help: 'Comments with a link, your own comments and a second comment by the same person still get none.' })}
      ${field({ label: 'Keywords (comma-separated; not needed with "every comment")', name: 'keywords', value: keywords, attrs: 'placeholder="plus"' })}
      ${field({ label: 'DM message (sent exactly as written; link + short steps)', name: 'message', type: 'textarea', value: r?.message ?? '', attrs: 'rows="5" maxlength="900"' })}
      ${field({ label: 'Public reply under the comment (optional)', name: 'publicReply', value: r?.public_reply ?? '', attrs: 'maxlength="300" placeholder="DM check karo ✅"' })}
      ${field({ label: 'On: send this video’s DM for eligible comments', name: 'enabled', type: 'checkbox', value: Boolean(r?.enabled) })}
      <div class="row"><button class="btn primary sm" type="submit">Save</button><button class="btn sm" type="button" data-dm-check="${v.id}">Check now (nothing is sent)</button></div>
    </form>
    ${r ? html`<p class="small muted">Sent ${c.sent ?? 0} · failed ${c.failed ?? 0} · skipped ${c.skipped ?? 0}</p>` : ''}
    ${v.recentSends?.length ? html`<ul class="small">${v.recentSends.map((s) => html`<li>${badge(DM_TONE[s.status] ?? '', s.status)} @${s.commenter_username} · ${fmtDate(s.sent_at ?? s.created_at)}${s.reason ? ` · ${s.reason}` : ''}</li>`)}</ul>` : ''}
    <div data-dm-out="${v.id}"></div>
  </div>`;
}

function openCorrection(prefill, done) {
  const close = modal('Open a correction', html`<form id="corr">${field({ label: 'Claim text (or part of it) that is wrong', name: 'claimText', value: '' })}${field({ label: 'What is actually true / why it is wrong', name: 'reason', type: 'textarea', value: prefill })}<button class="btn primary" type="submit">Find affected posts and draft fixes</button></form>`.toString(), {
    onMount: (m) => {
      m.querySelector('#corr').onsubmit = (e) => {
        e.preventDefault();
        act(e.submitter, async () => {
          await api('POST', '/api/corrections', readForm(e.target));
          close();
          done();
        }, 'Correction drafted for review');
      };
    },
  });
}
