// Check while there is no finished video to check (pure): what the page says and offers, from what the server says about the making of it
// (GET content/:id `making`, src/content/making.js). Nothing here guesses: a time stands only where the server gave one.
import { fmt, STRINGS } from '../../strings/en.js';
import { MAKING as M } from '../../strings/en.making.js';
import { REMAKE } from '../../strings/en.remake.js';
import { home } from '../../strings/en.home.js';
import { safety } from '../../strings/en.safety.js';
import { missingText } from '../../core/missing.model.js';
import { doingOf } from '../home/side.model.js';
import { timeText } from '../../core/clock.js';
import { localParts } from '../../../js/publish-spacing.js';

const OPEN = STRINGS.review.workshop;
const SAFETY = Object.freeze({ href: '#/settings/safety', label: home.posting.safety });
const PLACE = Object.freeze({ script: 'script', recording: 'record', words: 'edit', clip: 'how', plan: 'plan', voice: 'make', animated: 'make' });
const LOOK = Object.freeze({ done: 'done', running: 'now', waiting: 'wait', held: 'wait', failed: 'bad', later: 'next' });
const MINUTES_FROM = 300; // an estimate this long is said in whole minutes, a shorter one in steps of ten seconds: it never looks exact

/** 95 -> '1 min 35 s'. */
export function spanOf(seconds) {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return [m && `${m} min`, (s || !m) && `${s} s`].filter(Boolean).join(' ');
}
const aboutOf = (seconds) => spanOf(seconds < MINUTES_FROM ? Math.max(10, Math.round(seconds / 10) * 10) : Math.round(seconds / 60) * 60);

const waits = (step) => step.state === 'waiting' || step.state === 'held';

/** What a waiting step waits for. */
function waitText(step, { ahead, paused }) {
  if (paused || step.state === 'held') return M.paused;
  if (step.again) return step.againAt ? fmt(M.againAt, { time: timeText(localParts(Date.parse(step.againAt)).time) }) : M.again; // on the clock of the device he looks at
  return ahead ? fmt(ahead === 1 ? M.ahead.one : M.ahead.many, { n: ahead }) : M.starts;
}

/** Why nothing goes on until he switches it back on (Settings, "Stop and pause"), as a sentence; '' while nothing holds the work. */
function holdOf(steps, paused, plain) {
  const at = steps.find(waits);
  if (at?.state === 'held') return plain(at.why) || M.held;
  return at && paused ? safety.worker.paused : '';
}

/** The two texts that go on with the clock, `since` seconds after the server's answer: ready (when all of it is done; '' = not known) and now (the running step). */
export function timesOf(making, since) {
  const open = making.steps.filter((s) => s.state !== 'done');
  const [at] = open;
  const so = at.state === 'running' ? at.seconds + since : 0;
  const left = at.about - so;
  const over = at.about !== null && left < 0;
  const free = !waits(at) || waitText(at, making) === M.starts; // nothing of the app or of his comes before it
  const ready = free && !over && open.every((s) => s.about !== null) ? fmt(M.ready, { time: aboutOf(left + open.slice(1).reduce((sum, s) => sum + s.about, 0)) }) : '';
  const time = spanOf(so);
  const now = at.state !== 'running' ? '' : at.about === null ? fmt(M.soFar, { time }) : over ? fmt(M.longer, { time }) : fmt(M.left, { time, left: aboutOf(left) });
  return { ready, now };
}

function rowsOf(making) {
  const said = (s) => {
    if (waits(s)) return waitText(s, making);
    if (s.state === 'failed') return M.stopped;
    return s.state === 'later' && s.about !== null && making.state === 'making' ? fmt(M.about, { time: aboutOf(s.about) }) : '';
  };
  return making.steps.map((s) => ({ id: s.id, name: M.step[s.id], look: LOOK[s.state], say: said(s) }));
}

function notesOf(making) {
  if (making.where === 'kaggle') return [M.kaggle];
  const runs = making.steps.some((s) => s.state === 'running') && !making.stop;
  return [...(making.steps.some((s) => s.about === null) ? [M.noTime] : []), M.keepOn, ...(runs ? [M.noStop] : [])];
}

/** What the app listens to meanwhile: his own edit does not wait for it (src/content/hears.js). */
const besideOf = (m) => [m.beside].filter(Boolean);

const OF = Object.freeze({
  making: (m, { plain }) => {
    const hold = holdOf(m.steps, m.paused, plain);
    const goesOn = () => ({ lines: [...(m.seconds ? [fmt(M.long, { time: spanOf(m.seconds) })] : []), M.leave], notes: notesOf(m) });
    return { rows: rowsOf(m), stop: m.stop, ...(hold ? { title: M.title.paused, lines: [hold], main: SAFETY } : goesOn()) };
  },
  failed: (m, { plain, missing }) => {
    const step = m.steps.find((s) => s.state === 'failed');
    const why = plain(step.why);
    return { lines: [...missing, ...besideOf(m)], rows: rowsOf(m), why: why ? fmt(REMAKE.why, { why }) : REMAKE.whyUnclear, go: step.id === 'check' ? { stage: 'qc', label: M.checkAgain } : { stage: 'render', label: M.makeAgain } };
  },
  notMade: (m, { edited, missing }) => ({ lines: [edited ? M.editSaved : M.scriptReady, ...missing, ...besideOf(m)], go: { stage: 'render', label: M.make } }),
  needs: (m, { id }) => ({ lines: [M.needs[m.needs].line], to: null, main: { href: `#/${PLACE[m.needs]}/${id}`, label: M.needs[m.needs].button } }),
  busy: (m, { plain }) => {
    const hold = holdOf([m.work], m.paused, plain);
    const rows = [{ id: 'busy', name: home.working[doingOf({ type: m.doing })], look: LOOK[m.work.state], say: waits(m.work) ? waitText(m.work, m) : '' }];
    return { rows, ...(hold ? { title: M.title.workPaused, lines: [hold], main: SAFETY } : { lines: m.says ? [m.says, M.hearLeave] : [M.after] }) };
  },
});

/**
 * The page, or null when there is a finished video (or none is to be made now): { kind, title, lines, rows: [{ id, name, look, say }], notes, why,
 * go: the black button (stage: what it starts, for the question before it), main: the black link, to: the white link, stop: the job he can take back, edited }.
 * plain(text) turns a reason of the server into plain words, '' = it is not clear. workshop: where this kind of video is changed ('edit' or 'make').
 */
export function makingPage(detail, { workshop = 'make', plain = () => '' } = {}) {
  const making = detail?.making;
  if (!making || making.state === 'made') return null;
  const id = encodeURIComponent(detail.item.id);
  const edited = making.steps ? making.steps[0].id === 'edit' : workshop === 'edit';
  const missing = [missingText(detail.noWords, 'edit', { named: true })].filter(Boolean);
  const to = edited ? { href: `#/edit/${id}`, label: OPEN.edit } : { href: `#/make/${id}`, label: OPEN.make };
  return { kind: making.state, title: M.title[making.state], edited, needs: making.needs, doing: making.doing, hears: Boolean(making.says), lines: [], rows: [], notes: [], why: '', go: null, main: null, to, stop: null, ...OF[making.state](making, { id, edited, plain, missing }) };
}

/** The video is there while he is typing on the page: it waits for his press. */
export const READY_PAGE = Object.freeze({ kind: 'ready', title: M.title.ready, lines: [M.watch], rows: [], notes: [], why: '', go: { label: M.show }, main: null, to: null, stop: null });

/** The step bar on Check for this page: the steps before Check that happened, and the link to his edit. */
export function barOf(page, contentId) {
  const { kind, edited } = page;
  const toEdit = { 2: `#/edit/${encodeURIComponent(contentId)}` };
  if (page.hears) return { done: [0, 1], links: toEdit };
  const filmed = page.needs === 'words' || page.doing?.startsWith('takes.');
  if (kind === 'needs' || (kind === 'busy' && page.doing !== 'takes.join')) return { done: page.needs === 'script' || page.doing === 'content.script' ? [] : filmed ? [0, 1] : [0], links: {} };
  return { done: edited ? [0, 1, 2] : kind === 'making' ? [0, 1] : [0], links: edited ? toEdit : {} };
}
