// The Comment → DM rule box of one video or one image post (its Instagram carousel): the form, its counts, its last
// DMs and "Check now". Community → Comment → DM shows one per video; an image post's page in Posts shows its own.
// The server takes either id on the same routes (/api/content/:id/keyword-dm).
import { api, act, html, mount, badge, fmtDate, field, readForm } from '../lib.js';

// A DM's row in the log, toned like the rest of the app's badges.
const DM_TONE = { sent: 'pass', failed: 'fail', sending: 'running', skipped: '' };

/** Why no DM can go out at all (the Setup switch, Instagram, its permission), or null. `d` is the API's readiness. */
export function dmWhyOff(d) {
  if (!d.globalEnabled) return 'Comment → DM is off: switch it on in Setup → Advanced. Nothing is sent until then.';
  if (!d.connected) return 'Instagram is not connected: connect it on the Publishing page.';
  if (!d.scope) return 'Instagram needs the comments permission: reconnect it on the Publishing page.';
  return null;
}

/** One rule's box. `v`: { id, title, rule, counts, recentSends, posts, commentChecks }; `noun`: 'video' or 'post'. */
export function dmCard(v, { noun = 'video' } = {}) {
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
      ${field({ label: 'Public reply under the comment (optional)', name: 'publicReply', value: r?.public_reply ?? '', attrs: 'maxlength="300" placeholder="Check my DM ✅"' })}
      ${field({ label: `On: send this ${noun}’s DM for eligible comments`, name: 'enabled', type: 'checkbox', value: Boolean(r?.enabled) })}
      <div class="row"><button class="btn primary sm" type="submit">Save</button><button class="btn sm" type="button" data-dm-check="${v.id}">Check now (nothing is sent)</button></div>
    </form>
    ${r ? html`<p class="small muted">Sent ${c.sent ?? 0} · failed ${c.failed ?? 0} · skipped ${c.skipped ?? 0}</p>` : ''}
    ${v.recentSends?.length ? html`<ul class="small">${v.recentSends.map((s) => html`<li>${badge(DM_TONE[s.status] ?? '', s.status)} @${s.commenter_username} · ${fmtDate(s.sent_at ?? s.created_at)}${s.reason ? ` · ${s.reason}` : ''}</li>`)}</ul>` : ''}
    <div data-dm-out="${v.id}"></div>
  </div>`;
}

/** Make every rule box in `root` work: Save (then `refresh()`), and Check now (a dry run: nothing is sent). */
/** What "Check now" found. A sentence in `skipped` is the reason nothing was looked at; a number is only how many were passed over. */
export function checkResult(r, notLive) {
  // A check that could not read Instagram says so first: never "nobody new" after a failed read.
  const problems = r.problems?.length ? html`<div class="alert danger small"><span>Could not check: ${r.problems.map((p) => p.problem).join(' · ')}</span></div>` : '';
  return html`${problems}${typeof r.skipped === 'string' ? html`<p class="small">${r.skipped}</p>`
    : r.wouldSend?.length ? html`<p class="small">${r.wouldSend.length} would get the DM now:</p><ul class="small">${r.wouldSend.map((w) => html`<li>@${w.username}: ${w.text}</li>`)}</ul>`
      : r.problems?.length ? ''
        : html`<p class="small">${r.checkedPosts ? 'Nobody new to DM right now.' : notLive}</p>`}`;
}

export function wireDmCards(root, refresh, { noun = 'video' } = {}) {
  const notLive = noun === 'video' ? 'No Instagram post of this video to check yet.' : 'This post is not on Instagram yet: nothing to check.';
  root.querySelectorAll('[data-dm-form]').forEach((form) => {
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = readForm(form);
      act(e.submitter, async () => {
        const r = await api('PUT', `/api/content/${encodeURIComponent(form.dataset.dmForm)}/keyword-dm`, { keywords: String(f.keywords ?? '').split(',').map((k) => k.trim()).filter(Boolean), message: f.message, publicReply: f.publicReply, enabled: f.enabled === true, everyComment: f.everyComment === true });
        await refresh();
        return r;
      }, (r) => (!r?.enabled ? 'Saved (off: nothing is sent)' : 'Saved and ON: the app checks Instagram for eligible comments. Use Check now to verify what Meta lets it read.'));
    };
  });
  root.querySelectorAll('[data-dm-check]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      const r = await api('POST', `/api/content/${encodeURIComponent(b.dataset.dmCheck)}/keyword-dm/check`);
      const out = root.querySelector(`[data-dm-out="${b.dataset.dmCheck}"]`);
      mount(out, checkResult(r, notLive));
      return r;
    });
  });
}
