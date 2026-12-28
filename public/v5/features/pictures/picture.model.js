// UI3 step 9: one picture post as the page draws it. Pure: the detail of GET /api/image-posts/:id in, the model out. The post is its stored
// pictures (the JPG that is posted), never a redrawing of them. `keep` = the slides last shown: while the post is being drawn the server has
// cleared its pictures, so the page keeps the last good ones on screen, dimmed.
import { langOf, ownFile, plainReason, safeLink } from '../../../v2/features/posts/posts.api.js';
import { PIC } from '../../strings/en.pictures.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { fmt } from '../../strings/en.js';
import { stateWord } from './pictures.list.model.js';
import { isSetAside } from './again.model.js';
import { smallLetters } from './small.model.js';
import { problemWords } from './imported.model.js';
import { placeNames } from '../../core/place-names.js';

const S = PIC.slide;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plain = (s) => String(s ?? '').replace(/\*/g, '');
const NOTE_STATES = new Set(['review', 'approved', 'publishing', 'published']);

function slidesOf(d) {
  const files = (Array.isArray(d.slideFiles) ? d.slideFiles : []).map((f) => [f?.jpg, f?.png].find(ownFile) ?? null).filter(Boolean);
  const text = Array.isArray(d.slideText) ? d.slideText : [];
  const total = files.length;
  return files.map((src, i) => {
    const said = clip((Array.isArray(text[i]) ? text[i] : []).map(plain).filter(Boolean).slice(0, 2).join('. '), 160);
    return Object.freeze({ n: i + 1, src, alt: said ? fmt(S.alt, { n: i + 1, total, text: said }) : fmt(S.altPlain, { n: i + 1, total }) });
  });
}

/** The why under a post: a failure in plain words, his own note on a rejection, a saved posting note as the server wrote it, with the places of this look. */
function whyOf(d) {
  const raw = String(d.lastError ?? '').trim();
  if (!raw || isSetAside(d)) return null; // a post that was written again says so in its next step, in the page's own words
  if (d.state === 'failed') return plainReason(raw)?.plain ?? null;
  if (d.state !== 'rejected' && !NOTE_STATES.has(d.state)) return null;
  const found = problemWords(raw); // what a check of an imported design found is said in plain words
  if (found && d.importStatus === 'saved_unchecked' && d.importChecks === 'failed') return null; // listed with the design (imported.js)
  return found ?? placeNames(raw);
}

/** @param {object} d detail  @param {{ keep?: object[] }} [opts] */
export function pictureModel(d, { keep = [] } = {}) {
  const word = stateWord(d.state);
  const job = d.job && typeof d.job === 'object' ? d.job : null;
  const jobKind = !job ? null : /\.make$/.test(String(job.type)) ? 'make' : 'post';
  const drawing = d.state === 'generating' || jobKind === 'make';
  const own = slidesOf(d);
  const reused = own.length === 0 && drawing && keep.length > 0;
  const writing = drawing && Boolean(job) && d.spec === null; // the AI is still at it: there are no words yet
  const slides = reused ? keep : own;
  return Object.freeze({
    id: String(d.id), title: String(d.title || '') || PIC.untitled, lang: langOf(d.title), key: word.key, word: writing ? MAKE.writing.word : word.text, tone: word.tone, state: d.state,
    making: drawing && Boolean(job), jobKind, job, paused: job?.status === 'paused',
    writing,
    fixedForm: d.generation?.method === 'template' && !d.importStatus, // no AI answered: the news was put into a fixed form
    needsKey: d.state === 'failed' && /No AI is set up/i.test(String(d.lastError ?? '')),
    slides: Object.freeze(slides), total: slides.length, dimmed: reused, noSlides: slides.length === 0,
    caption: typeof d.caption === 'string' ? d.caption : null,
    issues: Object.freeze((Array.isArray(d.renderIssues) ? d.renderIssues : []).filter((x) => typeof x === 'string' && x.trim())),
    small: smallLetters(d),   // the same notes, with the slide each one is about
    why: whyOf(d),
    links: Object.freeze({ instagram: safeLink(d.igUrl), facebook: safeLink(d.fbUrl), youtube: safeLink(d.ytUrl) }),
  });
}

/** How long the page waits before it reads the post again (a job, or the checks of an imported design): null when nothing is running (it does not ask), a minute when the job is paused, a few seconds otherwise. */
export const pollMs = (d) => (d?.job ? (d.job.status === 'paused' ? 60_000 : 3000) : d?.checking ? 3000 : null);

/** The slide an arrow key (or Home or End) moves to: one step at a time, never past the ends; any other key keeps the slide. */
export function slideKey(index, key, count) {
  if (!(count > 0)) return 0;
  const last = count - 1;
  if (key === 'ArrowRight' || key === 'ArrowDown') return Math.min(last, index + 1);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  return index;
}
