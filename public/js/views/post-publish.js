// v1 Posts page: what it says about a platform that was tried and is not live, from what the API derives (publishStatus,
// publishLive, publishMissing, publishUnconfirmed, publishNotes). An unconfirmed platform may already show the post, so
// the page says to look first, shows the saved note as it is, and never says it "is not yet" live.
import { html } from '../lib.js';

const NAMES = Object.freeze({ instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' });
const SHOWN = new Set(['review', 'approved', 'publishing', 'published']);
const known = (list) => (Array.isArray(list) ? list : []).filter((k) => NAMES[k]);
const said = (keys, rest) => `${new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(keys.map((k) => NAMES[k]))} ${keys.length > 1 ? 'are' : 'is'} ${rest}`;

/** The platforms the app could not confirm, in a state where that matters. */
export const unconfirmedPlatforms = (p) => (SHOWN.has(p.state) ? known(p.publishUnconfirmed) : []);

/** [badge text, tone] when a platform is missing or unconfirmed; null: the usual state badge. */
export function publishBadge(p) {
  const unknown = unconfirmedPlatforms(p);
  const live = known(p.publishLive);
  const missing = known(p.publishMissing);
  if (p.state === 'published' && p.publishStatus === 'partial' && live.length && missing.length) {
    const pending = missing.filter((k) => !unknown.includes(k));
    const parts = [said(live, 'live'), ...(unknown.length ? [said(unknown, 'not confirmed')] : []), ...(pending.length ? [said(pending, 'not yet')] : [])];
    return [`Partly published: ${parts.join(', ')}`, 'warn'];
  }
  return unknown.length ? ['Not confirmed', 'warn'] : null;
}

/** The alerts at the top of the post: look at the profile (with the saved note), and any other platform's last note. */
export function publishNotices(d) {
  if (!SHOWN.has(d.state)) return '';
  const unknown = unconfirmedPlatforms(d);
  const others = known(Object.keys(d.publishNotes ?? {})).filter((k) => !unknown.includes(k));
  return html`${unknown.map((k) => html`<div class="alert warn"><span><strong>Not confirmed: open your ${NAMES[k]} profile before you publish again</strong><br>${d.publishNotes?.[k] ?? ''}</span></div>`)}${others.map((k) => html`<div class="alert warn"><span>The last attempt said: ${d.publishNotes[k]}</span></div>`)}`;
}
