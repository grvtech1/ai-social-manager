// App v5 (UI3 Settings slice C3): the live part of Backups and repairs in the page. It writes the fixed frame of ops.view.js once, fills each card from the
// controller's state (a card whose markup did not change is not touched, so a choice being made in one card is never wiped by another), and carries clicks
// and keys to the controller. Focus rules: a confirm opens with focus on Cancel; Cancel and Esc put focus back on the button that opened it; after a change
// focus stays on the control that was pressed, or goes to its card when that control is gone; focus that is somewhere else is left alone. The page sends
// nothing itself and holds no secret and no typed word: the choices it keeps (which account, which copy) are only choices. A link only scrolls and focuses:
// it never starts anything. Browser only: the rules are in ops.ctl.js and ops.model.js, the markup in ops.view*.js.
import { createOperationsController } from './ops.ctl.js';
import { frameView, regionViews } from './ops.view.js';
import { partOf } from './ops.model.js';
import { needsOf } from './ops.needs.model.js';
import { MAX_CHARS } from './ops.links.model.js';
import { NO_FILM_PICKS, filmsTarget, oldIds } from './ops.films.model.js';
import { ROLE_KEYS } from './ops.read.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const all = (box, selector) => [...(box?.querySelectorAll?.(selector) ?? [])];
const fidOf = (el) => el?.dataset?.fid ?? null;

const LOOK_MS = 15_000; // while work goes on the list of jobs is read again this often (only while this page is in front of him)
const OLD_MS = 60_000; // a page he comes back to is read again when it is older than this
const NO_PICKS = Object.freeze({ open: Object.freeze([]), vault: null, cloud: null, riso: null, links: null, films: NO_FILM_PICKS });
const repeat = (fn, ms) => { const timer = setInterval(fn, ms); timer.unref?.(); return () => clearInterval(timer); };

/**
 * deps: view (the Settings page), doc, request(method, path, body), listen(type, fn) on the view, isAlive(), phone() (this page may not change anything),
 * onPhone() (the app said "laptop only"), reload() (Reload page), timeZone. Returns { show(part), redraw, wipe, destroy }: show() reads every card (when the
 * Operations group is on screen) and then only scrolls to the card a deep link named; redraw() draws again after the page was written again; wipe() closes
 * a question that is open and forgets the choices being made. now() is the clock, every(fn, ms) calls fn again and again and returns its stop.
 */
export function mountOperations({ view, doc, request, listen, isAlive, reload = () => doc.defaultView?.location?.reload?.(), phone, onPhone, timeZone, now = () => Date.now(), every = repeat }) {
  const ctl = createOperationsController({ request, phone, onPhone, timeZone, now });
  let onScreen = false; // this section is the open one
  const slot = () => view.querySelector('[data-slot="operations"]');
  let cache = new Map(); // the markup last written to each region
  let framed = null; // the slot the frame was written into
  let want = null; // { fid, part }: where focus goes once the card it is on has been drawn
  let opener = null; // { fid, part }: the control that opened the question that is open
  let logOpener = null; // the Log button that opened the log
  let drawnConfirm = null; // which question is on screen
  let picks = NO_PICKS; // which details are open, and choices being made (not sent): which copy, which account for each job, the pack name typed, the file of links
  let raised = new Set(); // the rows that needed him: they stand at the top and stay there until he leaves this section
  let noted = null; // the answer about links that was last shown

  const regionOf = (box, name) => all(box, '[data-region]').find((el) => el.dataset.region === name) ?? null;
  const findFid = (box, fid) => (fid ? all(box, '[data-fid]').find((el) => fidOf(el) === fid) ?? null : null);

  // Where focus is, in words that survive a redraw: the control's own name and the card it is on. Null outside a card (the frame is not redrawn).
  function holdOf(box, el) {
    const card = all(box, '[data-region]').find((r) => r.contains(el));
    return card ? { fid: fidOf(el), part: card.dataset.region } : null;
  }

  function settle(box, state, mine, held) {
    const key = state.confirm ? `${state.confirm.kind}:${state.confirm.part}:${JSON.stringify(state.confirm.target ?? null)}` : null; // a question about another thing starts on Cancel again
    if (key && key !== drawnConfirm) want = { fid: `cancel:${state.confirm.part}`, part: state.confirm.part };
    drawnConfirm = key;
    if (!want || !mine) return;
    if (state.busy) { // while a change runs the card is drawn again: focus is restored once it has settled, unless he has moved it himself meanwhile
      if (held?.fid && held.fid !== want.fid && findFid(box, held.fid)) want = held; // the button of the answered question is gone, so it never counts as moved
      return;
    }
    const card = regionOf(box, want.part);
    const el = findFid(box, want.fid) ?? (card && !card.hidden ? card : null); // never a card that is not on the page
    if (!el) return; // the card is still being changed: focus goes there once it has settled
    focusInPlace(el);
    want = null;
  }

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    const state = ctl.state();
    if (framed !== box) { box.innerHTML = String(frameView()); framed = box; cache = new Map(); }
    const active = doc.activeElement;
    const mine = !active || active === doc.body || box.contains(active); // focus on something else (another group, a field) is left alone
    const held = active && active !== doc.body && box.contains(active) ? holdOf(box, active) : null; // a reading draws a card again too
    if (state.notes.cloud?.kind === 'cloud-roles' && picks.cloud) picks = { ...picks, cloud: null }; // the save was answered: the boxes show what the app reports
    if (state.notes.riso?.kind === 'riso-activate' && state.notes.riso.tone === 'ok' && picks.riso) picks = { ...picks, riso: null }; // the pack name was used: the box is empty again
    const listed = state.src.films.data?.rows; // a video that left the list loses its tick: nothing comes back ticked
    if (listed && picks.films.ticked.some((id) => !listed.some((r) => r.id === id))) pickFilms({ ticked: picks.films.ticked.filter((id) => listed.some((r) => r.id === id)) });
    if (state.links !== noted) { noted = state.links; if (noted) picks = { ...picks, links: null }; } // the links were read in: the answer takes the place of the file's lines
    for (const [name, markup] of regionViews(state, { phone: phone(), timeZone, picks, now: now() })) {
      if (cache.get(name) === markup) continue;
      const el = regionOf(box, name);
      if (!el) continue;
      el.innerHTML = markup;
      el.hidden = markup === ''; // a card with nothing to say (the Riso card while its switch is off) is not on the page at all
      cache.set(name, markup);
    }
    raise(box, state);
    if (held && !want && (!doc.activeElement || doc.activeElement === doc.body)) want = held; // what had focus was drawn again: focus goes back to it
    settle(box, state, mine, held);
  }
  /** A row that needs him comes up out of its fold, to the place under the first sentence. */
  function raise(box, state) {
    raised = new Set([...raised, ...needsOf(state, { now: now(), timeZone }).parts]);
    const place = box.querySelector('[data-needs]');
    if (!place) return;
    for (const id of raised) { const row = regionOf(box, id); if (row && row.parentElement !== place) place.append(row); }
  }
  const stopListening = ctl.subscribe(paint);

  const valueOf = (box, selector) => box.querySelector(selector)?.value ?? null;
  const rolesOf = (box) => Object.fromEntries(all(box, '[data-ops-pick="role"]').filter((el) => ROLE_KEYS.includes(el.dataset.role)).map((el) => [el.dataset.role, el.value]));
  // The thing a change names: a job, a backup or an account list, from the card. The controller checks it against what the app reported.
  const targetOf = (box, el) => {
    const kind = el.dataset.kind;
    if (kind === 'cloud-roles') return rolesOf(box);
    if (kind?.startsWith('vault-')) return valueOf(box, '#ops-vault-stamp');
    if (kind === 'links-read') return picks.links?.text ?? null;
    if (kind === 'films-delete') return filmsTarget(el.dataset.key, ctl.state().src.films.data, picks.films);
    return kind === 'riso-activate' ? valueOf(box, '#ops-riso-sha') : el.dataset.key ?? null;
  };

  /** The question is about the file it was asked for: another file, or none, closes it. */
  const dropLinksQuestion = () => { if (ctl.state().confirm?.part === 'links') ctl.cancelConfirm(); };

  const pickFilms = (more) => { picks = { ...picks, films: Object.freeze({ ...picks.films, ...more }) }; };
  /** A question about films names the videos it was asked for: a change of the ticks closes it. */
  const dropFilmsQuestion = () => { if (ctl.state().confirm?.kind === 'films-delete') ctl.cancelConfirm(); };

  /** The file of links he chose: read here only to show its lines. Nothing is sent. */
  async function takeLinks(file) {
    if (!file) return;
    const name = String(file.name ?? '').slice(0, 80);
    let links = { name, why: 'unreadable' };
    try { links = file.size > MAX_CHARS ? { name, why: 'big' } : { name, text: await file.text() }; } catch (err) { /* open in another program: the page says so */ }
    if (!isAlive()) return;
    picks = { ...picks, links };
    dropLinksQuestion();
    want = { fid: 'links-head', part: 'links' };
    paint();
  }

  listen('click', (ev) => {
    const el = ev.target?.closest?.('[data-ops]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    const part = partOf(el.dataset.part);
    if (!part || el.getAttribute('aria-disabled') === 'true') return;
    switch (el.dataset.ops) {
      case 'open': unfold(part, !picks.open.includes(part)); paint(); break;
      case 'see': reveal(part); break;
      case 'look': want = { fid: 'look', part: 'top' }; ctl.show(); break;
      case 'retry': want = { fid: `open:${part}`, part }; ctl.refresh(part); break;
      case 'reload': reload(); break;
      case 'act': opener = { fid: fidOf(el), part }; ctl.ask(el.dataset.kind, targetOf(box, el)); break;
      case 'cancel': want = opener ?? { fid: null, part }; ctl.cancelConfirm(); break;
      case 'confirm': want = opener ?? { fid: null, part }; ctl.confirmYes(); break;
      case 'log': logOpener = { fid: fidOf(el), part }; want = { fid: 'log-head', part }; ctl.openLog(el.dataset.key); break;
      case 'close-log': want = logOpener ?? { fid: null, part }; ctl.closeLog(); break;
      case 'drop-links': picks = { ...picks, links: null }; dropLinksQuestion(); want = { fid: 'links-file', part }; paint(); break;
      case 'films-open': want = { fid: 'films-open', part }; pickFilms({ open: !picks.films.open }); dropFilmsQuestion(); paint(); break;
      case 'films-sort': want = { fid: `films-sort:${el.dataset.key}`, part }; pickFilms({ sort: el.dataset.key }); paint(); break;
      case 'films-old': want = { fid: 'films-old', part }; pickFilms({ ticked: [...new Set([...picks.films.ticked, ...oldIds(ctl.state().src.films.data, now())])] }); dropFilmsQuestion(); paint(); break;
      default: break;
    }
  });
  listen('change', (ev) => {
    const el = ev.target?.closest?.('[data-ops-pick]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    if (el.dataset.opsPick === 'vault') picks = { ...picks, vault: el.value };
    else if (el.dataset.opsPick === 'links') takeLinks(el.files?.[0]);
    else if (el.dataset.opsPick === 'film') {
      const others = picks.films.ticked.filter((id) => id !== el.dataset.key);
      pickFilms({ ticked: el.checked ? [...others, el.dataset.key] : others });
      dropFilmsQuestion();
      paint();
    }
    else if (el.dataset.opsPick === 'riso') picks = { ...picks, riso: String(el.value ?? '').slice(0, 12) };
    else if (el.dataset.opsPick === 'role' && ROLE_KEYS.includes(el.dataset.role)) picks = { ...picks, cloud: { ...(picks.cloud ?? {}), [el.dataset.role]: el.value } };
  });
  listen('keydown', (ev) => {
    if (ev.key !== 'Escape' || !ctl.state().confirm || !slot() || !isAlive()) return;
    ev.preventDefault?.();
    want = opener ?? null;
    ctl.cancelConfirm();
  });

  /** The details of a row, open or closed. */
  function unfold(part, on) {
    const others = picks.open.filter((id) => id !== part);
    picks = { ...picks, open: on ? [...others, part] : others };
  }

  /** Only moves the eye: opens the details of a row (never the long list of finished work), scrolls to it and puts focus on it. */
  function reveal(field) {
    const part = partOf(field);
    if (part && part !== 'jobs' && slot()) { unfold(part, true); paint(); }
    const card = part && slot() ? regionOf(slot(), part) : null;
    const fold = card?.closest?.('details');
    if (fold) fold.open = true;
    if (card && !card.hidden) { card.scrollIntoView?.({ block: 'start' }); card.focus?.({ preventScroll: true }); }
  }

  // The page keeps itself up to date while he looks at it: the list of jobs while work goes on, and everything when he comes back to an old page.
  const visible = () => onScreen && isAlive() && Boolean(slot()) && doc.visibilityState !== 'hidden';
  const stopLooking = every(() => { if (visible()) { if (ctl.going()) ctl.quiet(); else paint(); } }, LOOK_MS); // painting again only moves "Updated 2 min ago"
  const cameBack = () => { const { readAt, confirm } = ctl.state(); if (visible() && !confirm && readAt !== null && now() - readAt > OLD_MS) ctl.show(); };
  doc.addEventListener?.('visibilitychange', cameBack);

  return {
    /** Reads every card (reads only). `field` = a card named by a deep link: it only scrolls there and puts focus on the card. */
    show(field = null) {
      if (!slot()) return;
      onScreen = true;
      paint();
      reveal(field);
      ctl.show();
    },
    reveal,
    redraw: paint,
    wipe() { onScreen = false; framed = null; raised = new Set(); picks = NO_PICKS; want = null; opener = null; ctl.wipe(); ctl.closeLog(); paint(); },
    destroy() { stopLooking(); doc.removeEventListener?.('visibilitychange', cameBack); stopListening(); ctl.destroy(); },
  };
}
