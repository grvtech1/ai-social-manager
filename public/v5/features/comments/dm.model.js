// App v5 Comments, tool "Comment to DM": one video's rule as the form shows it, and back. Pure. The rule itself is the server's
// (GET/PUT /api/content/:id/keyword-dm); a rule he has not switched on sends nothing.
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';

const D = COM.dm;
const LINK = /^https?:\/\/\S+$/;

/** The link is the last line of the message (the app sends it as a button under the text). */
export function splitMessage(message) {
  const lines = String(message ?? '').replace(/\s+$/, '').split('\n');
  const last = lines.at(-1).trim();
  return LINK.test(last) ? { text: lines.slice(0, -1).join('\n').replace(/\s+$/, ''), link: last } : { text: lines.join('\n'), link: '' };
}

export const joinMessage = (text, link) => [String(text ?? '').trim(), String(link ?? '').trim()].filter(Boolean).join('\n');

const wordsOf = (json) => { try { const list = JSON.parse(json ?? '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };

export function formOf(rule) {
  const { text, link } = splitMessage(rule?.message);
  return {
    every: rule?.every_comment === 1, words: wordsOf(rule?.keywords_json).join(', '), message: text, link,
    publicReply: rule?.public_reply ?? '', enabled: rule?.enabled === 1,
  };
}

const keywords = (words) => String(words ?? '').split(',').map((w) => w.trim()).filter(Boolean);

/** His text and link as the saved message has them: then it goes back exactly as it was (a blank line before the link included). */
function messageOf(form, rule) {
  const saved = splitMessage(rule?.message);
  return rule?.message && saved.text === form.message && saved.link === form.link ? rule.message : joinMessage(form.message, form.link);
}

/** The body of the PUT. `rule`: the saved one, when there is one. */
export const ruleOf = (form, rule = null) => ({
  keywords: keywords(form.words), message: messageOf(form, rule),
  publicReply: form.publicReply.trim() || null, enabled: form.enabled, everyComment: form.every,
});

export function problemOf(form) {
  if (!form.every && !keywords(form.words).length) return D.needWord;
  if (!form.message.trim()) return D.needMessage;
  return form.link.trim() && !LINK.test(form.link.trim()) ? D.badLink : '';
}

/** Switching it on is his own act, and so is making it reach further: every comment, or a public reply under the comment. */
export const asksFirst = (form, rule) => form.enabled && (rule?.enabled !== 1
  || (form.every && rule.every_comment !== 1) || (Boolean(form.publicReply.trim()) && !rule.public_reply));
export const askText = (form) => {
  const who = form.every ? D.confirmEvery : fmt(D.confirmWord, { words: keywords(form.words).map((w) => `"${w}"`).join(', ') });
  return form.publicReply.trim() ? `${who} ${fmt(D.confirmPublic, { reply: form.publicReply.trim() })}` : who;
};
export const sameRule = (form, rule) => Boolean(rule) && JSON.stringify(ruleOf(form, rule)) === JSON.stringify(ruleOf(formOf(rule), rule));

/** What is connected and what is not, in words. */
export const readiness = (d) => [
  { ok: Boolean(d?.globalEnabled), text: d?.globalEnabled ? D.ready.switchOn : D.ready.switchOff },
  { ok: Boolean(d?.connected), text: d?.connected ? D.ready.connected : D.ready.notConnected },
  { ok: Boolean(d?.scope), text: d?.scope ? D.ready.scope : D.ready.noScope },
];
