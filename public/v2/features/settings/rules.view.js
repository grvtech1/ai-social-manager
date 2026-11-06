// R4-V2 P7-S2: Settings > Publishing rules. Five tabs: When and where, Platform options, Automatic publishing, Approval and alerts, Comments and DMs.
// The tab ids publishing and comment-dm are the v1 tab names, so an old ?tab= link still opens the right tab. Two tabs end with a pointer to the page that owns
// the related action (System has the emergency stop; the Inbox has the replies and each video's DM rule): this section only holds the settings.
// Section contract: render(host, rest, params, ctx) -> { destroy }. ctx: { edits, laptop, api, say, refresh }.
import { html } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { appendCards, mountForm } from './settings-b.form.js';
import { FIELDS, TAB_ORDER } from './settings-b.fields.js';

const T = STRINGS.settingsB;

const pointer = (text, href, label) => (panel, ctx) => {
  appendCards(panel, html`<p class="pps-pointer">${text} <a class="pps-link" href="${href}">${label}</a></p>`, { local: true, paint: ctx.paint });
};

const EXTRA = Object.freeze({
  publishing: pointer(T.emergency, '#/settings/system', T.openSystem),
  'comment-dm': pointer(T.commentsNote, '#/inbox', T.openInbox),
});

export async function render(host, _rest, _params, ctx) {
  const tabs = TAB_ORDER.rules.map((id) => ({ id, defs: FIELDS.rules[id], extra: EXTRA[id] }));
  return mountForm(host, { section: 'rules', tabs, ctx, label: T.tabsLabel.rules });
}
