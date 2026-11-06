import { api, act, html, mount, badge, fmtDate, tabs, field, readForm, modal, state } from '../lib.js';
import { dmCard, dmWhyOff, wireDmCards } from './dm-rule.js';
import { openAiCompare } from './ai-compare.js';

const CAT_TONE = { question: 'info', correction: 'warn', spam: 'fail', sensitive: 'fail', praise: 'pass', other: '' };

// A send the server refuses because the reply may already be on the platform needs the check-and-confirm step. Only the new Inbox has it, so this page says so.
// This page also runs inside the new app (Inbox > More tools): there he only has to go back; on the older app (its menu has no link to the new Inbox) the address is named.
const NEW_INBOX_TEXT = 'This reply may already be on the platform, and this older page cannot check it. Open the new Inbox (add ?ui=2 to the address, then go to #/inbox), find the comment there and choose.';
const BACK_TO_INBOX_TEXT = 'This reply may already be on the platform, and this page cannot check it. Go back to Inbox, find this comment there and choose.';
export const checkInNewInbox = (err, { inNewApp: inside = false } = {}) => (err?.status === 409 && err.details && typeof err.details === 'object' && 'lastJobId' in err.details ? new Error(inside ? BACK_TO_INBOX_TEXT : NEW_INBOX_TEXT) : err);
/** The new app mounts this page in a bridge host (public/v2/features/bridges/legacy-mount.js, data-bridge); the older app does not. */
export const inNewApp = (el) => Boolean(el?.closest?.('[data-bridge]'));

export async function render(el) {
  mount(el, html`<div class="view-head"><div><h1>Inbox and DM rules</h1><p class="muted">Comment and DM rules are both here. Replies go out after your approval. Comment → DM: set the link on the video's DM setup tab, manage keywords and the toggle here. Spam and sensitive comments are flagged; questions can become topics.</p></div>
    <div class="row"><button class="btn" data-fetch>Fetch comments now</button><button class="btn" data-import>Paste comments</button></div></div>
    <div class="tabs" id="c-tabs"></div><div id="c-body"></div>`);
  const body = el.querySelector('#c-body');
  const insideNew = inNewApp(el);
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
          <div class="row"><button class="btn sm" data-gen="${c.id}">Draft reply</button>${['sending', 'sent'].includes(c.status) ? '' : html`<button class="btn sm" data-compare="${c.id}" title="Draft a reply with Gemini and OpenRouter, blind (comments are private work, so Groq and Cloudflare are never used here): only the one you pick goes into the draft above — nothing is sent">AI compare…</button>`}<button class="btn sm" data-approve="${c.id}">Approve draft</button>${c.status === 'approved' ? html`<button class="btn sm primary" data-send="${c.id}" ${c.source === 'api' ? '' : 'disabled'} title="${c.source === 'api' ? 'Send through the API' : 'Imported comments must be answered in the app'}">Send</button>` : ''}${c.status === 'sent' ? html`<span class="badge good">sent</span>` : ''}</div>`}
      </div>`)}` : html`<div class="empty">No comments yet.</div>`);
      const on = (attr, fn) => body.querySelectorAll(`[${attr}]`).forEach((b) => {
        b.onclick = () => act(b, () => fn(b.getAttribute(attr)).then(() => views.comments()));
      });
      on('data-gen', (id) => api('POST', `/api/comments/${id}/draft`));
      on('data-approve', (id) => api('PUT', `/api/comments/${id}`, { status: 'approved', draft_reply: body.querySelector(`[data-draft="${id}"]`).value }));
      on('data-send', (id) => api('POST', `/api/comments/${id}/send`).catch((err) => { throw checkInNewInbox(err, { inNewApp: insideNew }); }));
      on('data-ignore', (id) => api('PUT', `/api/comments/${id}`, { status: 'ignored' }));
      on('data-topic', (id) => api('POST', `/api/comments/${id}/topic`));
      // Both free AIs draft this reply, blind; his pick only fills the draft above (Approve and Send stay his).
      body.querySelectorAll('[data-compare]').forEach((b) => {
        b.onclick = () => act(b, () => openAiCompare({ task: 'comments', target: b.dataset.compare, onPicked: () => views.comments() }));
      });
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
      const why = dmWhyOff(d);
      mount(body, html`<p class="small muted">Instagram only (a Facebook Page needs a messaging permission this app does not have; YouTube has no DMs). One DM per comment, within 7 days of it; each person gets it once per video. Your message goes out exactly as you write it. An image post's rule is on its page in Posts.</p>
        ${why ? html`<div class="alert warn">${why}</div>` : ''}
        ${d.videos.length ? d.videos.map((v) => dmCard(v)) : html`<div class="empty">No videos yet.</div>`}`);
      wireDmCards(body, () => views.dm());
    },
  };
  tabs(el.querySelector('#c-tabs'), [['comments', 'Comments'], ['dm', 'Comment → DM'], ['corrections', 'Corrections']], (k) => views[k]().catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`)));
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
