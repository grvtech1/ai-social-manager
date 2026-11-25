// R5 P5b: the reply under the AI Edit chat box. A "draft" answer (the Suggest edits switch is on: it put the change in the editor
// draft, or asked for suggestions) is drawn as a card in plain English with links to the editor; every other answer keeps the
// one line this tab has always shown (it is moved here word for word, so the switch off looks exactly as before).
// All text from the job is shown as text: the html helper escapes it.
import { html } from '../lib.js';
import { editorHref } from '../app-links.js';
import { EDITOR_CHAT as T } from '../strings.js';
import { chatReplyModel } from '../editor-chat-reply-model.js';

const editorLink = (id, section) => editorHref(id, `${section}=1`);

function cardHtml(chat, card, id) {
  return html`<section class="chat-card" aria-label="${T.cardLabel}">
    <p class="chat-card-quote small">"${chat.text}" →</p>
    <p class="chat-card-text">${card.text}</p>
    ${card.errors.length ? html`<p>${T.notDone}</p><ul class="chat-card-errors">${card.errors.map((e) => html`<li>${e}</li>`)}</ul>` : ''}
    ${card.storyboardNote ? html`<p class="help">${T.storyboardNote}</p>` : ''}
    ${card.seeChanges || card.seeSuggestions ? html`<p class="chat-card-links">${card.seeChanges ? html`<a class="btn sm" href="${editorLink(id, 'changes')}">${T.seeChanges}</a>` : ''}${card.seeSuggestions ? html`<a class="btn sm" href="${editorLink(id, 'suggest')}">${T.seeSuggestions}</a>` : ''}</p>` : ''}
  </section>`;
}

/** `chat` is the storyboard's last chat job { text, status, error, result } (or null); `id` the video. */
export function chatReplyHtml(chat, id) {
  if (!chat) return '';
  const card = chat.status === 'failed' ? null : chatReplyModel(chat.result);
  if (card) return cardHtml(chat, card, id);
  return html`<p class="small ae-chat-reply"><span class="muted">"${chat.text}" →</span> ${chat.status === 'failed' ? html`<span class="text-bad">${chat.error}</span>` : chat.result ? `${chat.result.reply}${chat.result.errors?.length ? ` (${chat.result.errors.join('; ')})` : ''}` : 'working…'}</p>`;
}
