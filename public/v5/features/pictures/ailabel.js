// His tick for Instagram's "AI info" label on a picture post (PUT …/ai-label). A small state machine and its markup, no DOM. It is not part of what he
// approved, so it takes nothing back. It stands with the slides while he may change them, and with "Where it goes" once the post is approved.
import { html } from '../../core/html.js';
import { lostReply } from '../../core/write-guard.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';

const A = MORE.ai;
const STATES = new Set(['review', 'approved', 'publishing', 'published']);
const IDLE = Object.freeze({ busy: false, want: false, say: '', bad: false });

/** calls = moreApi(); reload() reads the post again. */
export function createAiLabel({ calls, reload, onChange = () => {} }) {
  let st = IDLE;
  const set = (patch) => { st = Object.freeze({ ...st, ...patch }); onChange(st); };

  async function tick(on) {
    if (st.busy) return;
    set({ busy: true, want: Boolean(on), say: '', bad: false });
    let failure = null;
    try { await calls.aiLabel(Boolean(on)); } catch (err) { failure = err ?? new Error(''); }
    await reload().catch(() => {});
    if (!failure) set({ busy: false, say: A.saved });
    else set({ busy: false, say: lostReply(failure) ? A.unsure : fmt(A.failed, { why: whyText(failure) }), bad: true });
  }

  return Object.freeze({ state: () => st, tick, quiet() { st = Object.freeze({ ...st, say: '', bad: false }); } });
}

/** Has this post a label to choose? Only a carousel goes to Instagram, so a single picture and a post that is not a post yet have none. */
export const hasAiLabel = (raw) => typeof raw?.aiLabel === 'boolean' && Boolean(raw.spec) && raw.spec.format !== 'single' && STATES.has(raw.state);

export function aiLabelView(raw, st = IDLE) {
  if (!hasAiLabel(raw)) return '';
  const sent = Boolean(raw.igPostedAt || raw.igState?.carousel) || raw.state === 'publishing';
  const on = st.busy ? st.want : raw.aiLabel;
  return html`<div class="pic-ai"><label class="pic-tick"><input type="checkbox" data-ai data-focus="ai"${on ? html` checked` : ''}${sent || st.busy ? html` disabled` : ''}><span>${A.label}</span></label>${sent ? html`<p class="muted pic-help">${A.locked}</p>` : ''}<p class="pic-more-say${st.bad ? ' is-no' : ''}" role="status">${st.say}</p></div>`;
}
