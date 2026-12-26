// "Show a web page" (#/page/<video>/<line>): what the line is, what can be done on it, his draft (marks, stamps, how big) and what
// is sent to the server. Pure and immutable: every change returns a new draft, so a refused save never loses what he marked.
import { fmt } from '../../strings/en.js';
import { PAGECARD as W } from '../../strings/en.pagecard.js';
import { findOnPage, spokenWords, textBetween } from './page.words.model.js';

export const MOST_MARKS = 4;
export const MOST_STAMPS = 2;
const LONGEST = 300;
export const STAMP_KINDS = Object.freeze(['ok', 'no', 'warn']);
const enc = encodeURIComponent;

const FROM = Object.freeze({
  plan: (id) => `#/plan/${enc(id)}`,
  make: (id, line) => `#/make/${enc(id)}?shot=${enc(line)}`,
  edit: (id) => `#/edit/${enc(id)}`,
  script: (id) => `#/script/${enc(id)}`,
});

/** Where he came from: one of four screens of this video (never an address out of the link), else the plan. */
export function backOf(from, id, line) {
  const name = Object.hasOwn(FROM, from) ? from : 'plan';
  return Object.freeze({ href: FROM[name](id, line), label: W.back[name] });
}

/** Why nothing at all can be put on this line: { text, href?, words? }, or null. */
function blockOf(id, scene, video) {
  if (!scene) return Object.freeze({ text: W.block.noLine });
  if (video.locked === 'approved') return Object.freeze({ text: W.block.approved, href: `#/review/${enc(id)}`, words: W.block.openCheck });
  if (video.locked === 'scheduled') return Object.freeze({ text: W.block.scheduled, href: `#/post/${enc(id)}`, words: W.block.openPost });
  if (video.locked) return Object.freeze({ text: W.block.published });
  if (video.finished) return Object.freeze({ text: W.block.finished });
  if (scene.visualType === 'media') return Object.freeze({ text: W.block.ownFile });
  return null;
}

/** From GET .../presenter and GET .../storyboard: everything the screen needs about the line. */
export function screenOf(id, lineId, presenter, plan) {
  const scenes = presenter?.scenes ?? [];
  const at = scenes.findIndex((s) => s.id === lineId);
  const scene = at < 0 ? null : scenes[at];
  const video = plan?.video ?? {};
  const faceFirst = ['camera', 'avatar'].includes(presenter?.presenter?.mode);
  return Object.freeze({
    id,
    lineId,
    n: at + 1,
    line: scene?.narration ?? '',
    said: spokenWords(scene?.narration),
    sources: Object.freeze((presenter?.sources ?? []).filter((s) => s.url)),
    earlier: Object.freeze(presenter?.files?.pages ?? []),
    faceFirst,
    show: faceFirst ? (scene?.layout === 'face' ? 'full' : 'half') : null,
    versionId: plan?.versionId ?? null,
    laptop: plan?.canWrite === true,
    working: video.working === true,
    approved: Boolean(video.aiVoice && plan?.plan?.approved),
    block: blockOf(id, scene, video),
    saved: scene?.clip === 'page' && scene.clipAsset ? Object.freeze({ asset: scene.clipAsset, spec: scene.page ?? null }) : null,
  });
}

const markOf = (m) => Object.freeze({ text: m.text, near: Number.isFinite(m.near) ? m.near : null, word: m.word ?? '', style: m.style === 'box' ? 'box' : 'marker' });

/** The draft he starts with: what is on the line now, else an empty one. */
export function startDraft(screen) {
  const spec = screen.saved?.spec ?? {};
  return Object.freeze({
    asset: screen.saved?.asset ?? null,
    marks: Object.freeze((spec.marks ?? []).map(markOf)),
    stamps: Object.freeze((spec.stamps ?? []).map((s) => Object.freeze({ ...s }))),
    type: spec.type ?? null,
    click: spec.click ?? null,
    chip: spec.chip ?? null,
    sourceId: spec.sourceId ?? null,
    blurImages: spec.blurImages !== false,
    coverFields: spec.coverFields !== false,
    show: screen.show,
    looked: false,
    first: null, // the number of the first word he pressed, while the last one is still to come
  });
}

/** The draft on another picture. The marks stay; typing and a click were places on the old picture and do not move over. */
export function withPicture(draft, asset, sourceId = null) {
  if (draft.asset?.id === asset.id) return Object.freeze({ ...draft, asset });
  const first = draft.asset === null;
  return Object.freeze({ ...draft, asset, sourceId: sourceId ?? (first ? draft.sourceId : null), type: first ? draft.type : null, click: first ? draft.click : null, chip: first ? draft.chip : null, looked: false, first: null });
}

const bare = (url) => String(url ?? '').replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();

/**
 * Whose page this is, for the name the video shows on it: a source of the script with the same address, else the site's own name.
 * Without it the video would name the line's source over a page from somewhere else.
 */
export function namedFor(draft, screen, url) {
  if (draft.sourceId || draft.chip) return draft;
  const source = screen.sources.find((s) => bare(s.url) === bare(url));
  if (source) return Object.freeze({ ...draft, sourceId: source.id });
  const host = /^https?:\/\/(?:www\.)?([^/?#:]+)/i.exec(String(url ?? ''))?.[1];
  return host ? Object.freeze({ ...draft, chip: host.slice(0, 60) }) : draft;
}

const added = (draft, text, near, screen) => {
  if (draft.marks.length >= MOST_MARKS) return { draft, said: W.full };
  if (text.length > LONGEST) return { draft, said: W.tooLong };
  if (text.length < 2) return { draft, said: W.tooShort };
  const mark = markOf({ text, near, word: screen.said[0] ?? '' });
  return { draft: Object.freeze({ ...draft, first: null, marks: Object.freeze([...draft.marks, mark]) }), said: fmt(W.marked, { text }) };
};

/** A press on word number `i`: the first press begins a mark, the second ends it. { draft, said } */
export function pressWord(draft, words, i, screen) {
  if (draft.marks.length >= MOST_MARKS) return { draft: Object.freeze({ ...draft, first: null }), said: W.full };
  if (draft.first === null || draft.first >= words.length) return { draft: Object.freeze({ ...draft, first: i }), said: fmt(W.firstSaid, { word: words[i][0] }) };
  const { start, text } = textBetween(words, draft.first, i);
  const out = added(draft, text, start, screen);
  return { ...out, draft: Object.freeze({ ...out.draft, first: null }) };
}

/** The same without pressing: the words typed, taken as they stand on the page. { draft, said, ok } */
export function addTyped(draft, words, typed, screen) {
  const at = findOnPage(words, typed);
  if (!at) return { draft, said: W.notFound, ok: false };
  const out = added(draft, textBetween(words, at.start, at.end - 1).text, at.start, screen);
  return { ...out, ok: out.draft !== draft };
}

export const changeMark = (draft, i, change) => Object.freeze({ ...draft, marks: Object.freeze(draft.marks.map((m, j) => (j === i ? Object.freeze({ ...m, ...change }) : m))) });

/** Without mark `i`. A stamp that was drawn after it loses that tie; later ties move up one. */
export function removeMark(draft, i) {
  const stamps = draft.stamps.map((s) => {
    if (!Number.isInteger(s.mark) || s.mark < i) return s;
    const { mark, ...rest } = s;
    return Object.freeze(mark === i ? rest : { ...rest, mark: mark - 1 });
  });
  return Object.freeze({ ...draft, marks: Object.freeze(draft.marks.filter((_m, j) => j !== i)), stamps: Object.freeze(stamps) });
}

export const addStamp = (draft) => (draft.stamps.length >= MOST_STAMPS ? draft : Object.freeze({ ...draft, stamps: Object.freeze([...draft.stamps, Object.freeze({ text: '', kind: 'ok' })]) }));
export const changeStamp = (draft, i, change) => Object.freeze({ ...draft, stamps: Object.freeze(draft.stamps.map((s, j) => (j === i ? Object.freeze({ ...s, ...change }) : s))) });
export const removeStamp = (draft, i) => Object.freeze({ ...draft, stamps: Object.freeze(draft.stamps.filter((_s, j) => j !== i)) });

/** A new script for the same line: a "say" word that is gone from it is replaced by the first word. */
export function fitWords(draft, said) {
  const marks = draft.marks.map((m) => (m.word && !said.includes(m.word) ? Object.freeze({ ...m, word: said[0] ?? '' }) : m));
  return Object.freeze({ ...draft, marks: Object.freeze(marks) });
}

/** Where each mark stands on the picture; null = not on it. */
export const placesOf = (draft, words) => Object.freeze(draft.marks.map((m) => findOnPage(words, m.text, m.near)));

/** The `page` object of the two clip calls. */
export function specOf(draft) {
  const marks = draft.marks.map((m) => ({ text: m.text, ...(m.word ? { word: m.word } : {}), ...(m.near === null ? {} : { near: m.near }), ...(m.style === 'box' ? { style: 'box' } : {}) }));
  const stamps = draft.stamps.filter((s) => s.text.trim()).map((s) => ({ ...s, text: s.text.trim() }));
  return Object.freeze({
    ...(draft.sourceId ? { sourceId: draft.sourceId } : {}),
    marks,
    stamps,
    ...(draft.type ? { type: draft.type } : {}),
    ...(draft.click ? { click: draft.click } : {}),
    ...(draft.chip ? { chip: draft.chip } : {}),
    blurImages: draft.blurImages,
    coverFields: draft.coverFields,
  });
}

/** The body of the preview and (with `versionId`) of the save. */
export const bodyOf = (screen, draft) => Object.freeze({ sceneId: screen.lineId, assetId: draft.asset.id, page: specOf(draft), ...(draft.show ? { show: draft.show } : {}) });

/** His own look is needed: a new picture, or one where he lets pictures or typed fields show. */
export const needsLook = (draft) => Boolean(draft.asset) && (!draft.asset.privacy_checked || !draft.blurImages || !draft.coverFields);

/** Why the frames cannot be made yet ('' = they can). `places` = placesOf, null while the picture is not open. */
export function frameBlock(draft, places) {
  if (!draft.asset || places === null) return W.needPicture;
  if (!draft.marks.length) return W.needMark;
  return places.some((p) => p === null) ? W.needFix : '';
}

/** Why "Put it on this line" is off ('' = it is on). */
export function putBlock(screen, draft, places) {
  if (screen.block) return screen.block.text;
  if (!screen.laptop) return W.putPhone;
  if (screen.working) return W.putWorking;
  return frameBlock(draft, places) || (needsLook(draft) && !draft.looked ? W.needTick : '');
}

/** What the frames and the line were made from: it tells an old frame from a new one, and a changed draft from the saved one. */
export const signOf = (draft) => JSON.stringify([draft.asset?.id ?? null, specOf(draft), draft.show]);

/** Marks or stamps that are not on the line yet. */
export function unsaved(screen, draft) {
  if (!draft.marks.length && !draft.stamps.some((s) => s.text.trim())) return draft.first !== null;
  return signOf(draft) !== signOf(startDraft(screen));
}
