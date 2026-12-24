// App v5 (UI3 upload): the Instagram Trial Reel choice on the Post screen. The rule and the words are the older screen's
// (public/v2/shared/publish-extras.js trialOptions): all three choices, or only a normal Reel with a note when the account remembers that
// Instagram refused a Trial Reel once. Pure: accounts (GET /api/accounts, or null) and the chosen value in, markup out.
import { html } from '../../core/html.js';
import { trialOptions } from '../../../v2/shared/publish-extras.js';

const VALUES = Object.freeze(['MANUAL', 'SS_PERFORMANCE']);

/** The value to send as instagramTrial: 'MANUAL' | 'SS_PERFORMANCE', or null (a normal Reel), and null for an account that was refused. */
export const trialPick = (accounts, value) => (trialOptions({ accounts }).eligible && VALUES.includes(value) ? value : null);

/** The group under the platforms: radio choices (name p-trial), or the note and a link to Accounts. */
export function trialView({ accounts = null, value = '' } = {}) {
  const o = trialOptions({ accounts });
  if (!o.eligible) {
    return html`<div class="trial"><b>${o.legend}</b><p class="d" id="trial-note">${o.note}</p><a class="tlink" href="${o.link.href}">${o.link.label}</a></div>`;
  }
  const opts = o.options.map((opt) => html`<label class="wn trial-opt"><input type="radio" name="p-trial" value="${opt.value}"${opt.value === value ? html` checked` : ''}><b>${opt.title}</b><span>${opt.sub}</span></label>`);
  return html`<fieldset class="trial"><legend>${o.legend}</legend><div class="trial-opts">${opts}</div><p class="d">${o.help}</p></fieldset>`;
}
