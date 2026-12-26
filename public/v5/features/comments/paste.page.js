// App v5 Comments, tool: paste comments the app cannot read by itself (POST /api/comments/import). They are answered on the desk and
// copied by hand: the app never sends to a pasted one.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';

const P = COM.paste;
export const title = P.title;
export const lead = P.lead;
export const PLATFORMS = Object.freeze(['youtube', 'instagram']);
const MAX_TEXT = 100_000;

/** The videos he can name: the posts of that platform that are up. */
export const videoChoices = (posts, platform) => posts
  .filter((p) => p.platform === platform && ['published', 'uploaded_private'].includes(p.state))
  .map((p) => ({ id: p.id, title: p.title ?? '' }));

export const formView = () => html`<form class="cm-form cm-slip-form" id="cm-paste">
  <fieldset><legend>${P.platform}</legend>${PLATFORMS.map((p, i) => html`<label class="cm-radio"><input type="radio" name="platform" value="${p}"${i === 0 ? html` checked` : ''}> ${COM.platform[p]}</label>`)}</fieldset>
  <label class="cm-field">${P.video}<select name="postId" id="cm-paste-video"><option value="">${P.noVideo}</option></select></label>
  <label class="cm-field">${P.text}<textarea name="text" rows="8" maxlength="${MAX_TEXT}" aria-describedby="cm-paste-help"></textarea></label>
  <p class="cm-hint" id="cm-paste-help">${P.help}</p>
  <button type="submit" class="btn y cm-main">${P.add}</button>
  <div id="cm-paste-out"></div></form>`;

export const optionsView = (choices) => html`<option value="">${P.noVideo}</option>${choices.map((c) => html`<option value="${c.id}">${c.title}</option>`)}`;

/** The app takes 500 lines at a time: the last `left` of them stay in the box. */
export const leftOver = (text, left) => (left ? String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-left).join('\n') : '');

export const resultView = ({ added = null, left = 0, problem = '' }) => {
  if (problem) return html`<p class="cm-bad" role="alert">${problem}</p>`;
  if (added === 0) return html`<p class="cm-warn">${P.none}</p>`;
  return html`${left ? html`<p class="cm-warn">${fmt(P.left, { n: left })}</p>` : ''}<p class="cm-ok">${added === 1 ? P.added.one : fmt(P.added.other, { n: added })} <a class="cm-link" href="#/comments">${P.see}</a></p>`;
};

export function mount(root, { api, say, why }) {
  root.innerHTML = String(formView());
  const form = root.querySelector('#cm-paste');
  const out = root.querySelector('#cm-paste-out');
  const video = root.querySelector('#cm-paste-video');
  const button = form.querySelector('button[type="submit"]');
  let posts = [];
  let alive = true;
  let busy = false;
  const choices = () => { video.innerHTML = String(optionsView(videoChoices(posts, form.elements.platform.value))); };
  const show = (result) => { out.innerHTML = String(resultView(result)); say(out.textContent.trim()); };
  api.posts().then((rows) => { if (alive && Array.isArray(rows)) { posts = rows; choices(); } }, () => {});
  form.addEventListener('change', (ev) => { if (ev.target.name === 'platform') choices(); });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const text = form.elements.text.value;
    if (!text.trim()) { show({ problem: P.empty }); form.elements.text.focus(); return; }
    busy = true;
    button.disabled = true;
    button.textContent = P.adding;
    try {
      const { added, left = 0 } = await api.importLines({ platform: form.elements.platform.value, postId: video.value || null, text });
      if (!alive) return;
      if (added) form.elements.text.value = leftOver(text, left);
      show({ added, left });
    } catch (err) {
      if (alive) show({ problem: fmt(P.failed, { why: why(err) }) });
    }
    busy = false;
    button.disabled = false;
    button.textContent = P.add;
  });
  return () => { alive = false; };
}
