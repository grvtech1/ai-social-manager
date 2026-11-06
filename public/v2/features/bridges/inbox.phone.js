// R4-V2 wave 4 phone pass (R4-PHONE-PASS-PLAN-nov06.md, X1 and X2): the older Inbox page (public/js/views/community.js, "More tools") is 17,604 px high at
// 390 with 45 comments: every comment draws a draft box and five buttons. On a phone, and only there, this folds what is long, without taking anything away:
//  - every comment's reply area (the draft box and its buttons) goes behind ONE summary ("Write or send a reply"), one open at a time; the nodes are moved,
//    not copied, so the older page's own handlers (set on those nodes) keep working, and the open one stays open when the older page repaints;
//  - a list of more than SHOW_FIRST cards shows the first eight, then "Show N more" (comments, corrections and the Comment to DM cards alike). Eight, not ten:
//    ten cards were 2,733 px at 390, over the 2,500 px budget of a page on a phone.
// The older page repaints its body after every action, so the page is watched (startPhoneLayout) and folded again each time. The sizes of its tabs and
// buttons (44 px) are CSS (css/features/bridges.css). No edit of the older view. Pure at import; the DOM comes in through the nodes it is given.
import { STRINGS as S } from '../../strings/en.js';

const T = S.inbox.phone;
export const SHOW_FIRST = 8;
const PHONE = '(max-width: 47.99rem)'; // the one phone width of the v2 sheets
const BODY = '#c-body'; // where the older page draws its list
const fmt = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const phoneNow = () => globalThis.matchMedia?.(PHONE)?.matches === true;

/** The reply area of a comment card (its draft box and the row of buttons after it) behind one <summary>. A card without a draft box (a flagged one) is left alone. */
function foldReply(card, page) {
  const box = card.querySelector('textarea[data-draft]');
  if (!box || box.closest('details')) return;
  const kids = Array.from(card.children);
  const row = kids.includes(box) ? kids[kids.indexOf(box) + 1] : null;
  const doc = card.ownerDocument;
  const details = doc.createElement('details');
  details.className = 'pp-bridge-reply';
  const summary = doc.createElement('summary');
  summary.textContent = T.reply;
  const id = box.getAttribute('data-draft');
  box.replaceWith(details); // the folded area takes the draft box's place, then the box and its row move into it
  details.append(summary, box, ...(row ? [row] : []));
  if (page.getAttribute('data-pp-open') === id) details.setAttribute('open', ''); // the older page repainted: this one was open, keep it open
  details.addEventListener('toggle', () => {
    if (!details.hasAttribute('open')) {
      if (page.getAttribute('data-pp-open') === id) page.removeAttribute('data-pp-open'); // he closed it: do not reopen it on the next repaint
      return;
    }
    page.setAttribute('data-pp-open', id);
    for (const other of page.querySelectorAll('details.pp-bridge-reply')) if (other !== details) other.removeAttribute('open'); // one at a time
  });
}

function showAll(body) {
  const first = Array.from(body.children).find((c) => c.hasAttribute('data-pp-hidden'));
  body.setAttribute('data-pp-all', ''); // asked for: stays so after the older page repaints
  for (const card of body.querySelectorAll('[data-pp-hidden]')) card.removeAttribute('data-pp-hidden');
  body.querySelector('.pp-bridge-more')?.remove();
  (first?.querySelector('summary') ?? first?.querySelector('button'))?.focus();
}

/** The first SHOW_FIRST cards are shown, the rest wait behind one "Show N more" button after the last card. */
function capCards(body, cards) {
  const hidden = body.hasAttribute('data-pp-all') ? [] : cards.slice(SHOW_FIRST);
  for (const card of cards) {
    if (hidden.includes(card)) card.setAttribute('data-pp-hidden', '');
    else card.removeAttribute('data-pp-hidden');
  }
  const wrap = body.querySelector('.pp-bridge-more');
  if (!hidden.length) { wrap?.remove(); return; }
  const text = fmt(T.showMore, { n: hidden.length });
  if (wrap) { wrap.querySelector('button').textContent = text; return; }
  const doc = body.ownerDocument;
  const div = doc.createElement('div');
  div.className = 'pp-bridge-more';
  const button = doc.createElement('button');
  button.setAttribute('type', 'button');
  button.className = 'btn';
  button.textContent = text;
  button.addEventListener('click', () => showAll(body));
  div.append(button);
  body.append(div);
}

/** One pass over the older page: on a phone, fold the reply areas and cap the list. Safe to run again and again. */
export function enhancePage(page, { isPhone = phoneNow } = {}) {
  if (!isPhone()) return;
  const body = page.querySelector(BODY);
  if (!body) return;
  const cards = Array.from(body.children).filter((el) => el.classList.contains('card'));
  for (const card of cards) foldReply(card, page);
  capCards(body, cards);
}

/**
 * Folds the page now and again whenever the older page repaints (it paints its list after a request, and again after every action).
 * The watcher ignores its own changes and lets go of the page once it has left the document. opts (tests): isPhone, Observer (null = no watcher).
 */
export function startPhoneLayout(page, opts = {}) {
  const Observer = 'Observer' in opts ? opts.Observer : globalThis.MutationObserver;
  const run = () => enhancePage(page, opts);
  run();
  if (typeof Observer !== 'function') return;
  let busy = false;
  const watcher = new Observer(() => {
    if (!page.isConnected) { watcher.disconnect(); return; }
    if (busy) return;
    busy = true;
    try { run(); } finally {
      watcher.takeRecords(); // what the fold itself changed is not news
      busy = false;
    }
  });
  watcher.observe(page, { childList: true, subtree: true });
}
