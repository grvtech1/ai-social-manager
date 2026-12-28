// "How it looks" (#/how/<video>): what the video has now, his draft, and what one press would send. Pure and immutable.
// A field of the draft that is null (or missing) is a choice he has not touched: it follows the video.
import { HOW as W } from '../../strings/en.how.js';
import { NOTHING_ABOVE } from '../edit/place.rule.js';

export const MODES = Object.freeze(['camera', 'photo', 'avatar', 'none']); // "Nobody" never stands first
export const LOOKS = Object.freeze(['original', 'polish', 'depth']);
export const ORDERS = Object.freeze(['faceTop', 'clipTop']);
export const ROOMS = Object.freeze(['original', 'studio']);
export const CARDS = Object.freeze(['auto', 'blue', 'pink', 'neo']);
const STYLE_OF_LABEL = Object.freeze({ 'Blue & White': 'blue', 'Pink Vivid': 'pink', 'Neo-Pop': 'neo' }); // as the storyboard names them
const MOVING = Object.freeze(['stock', 'recording', 'ai', 'page', 'motion', 'media']);
const enc = encodeURIComponent;

const FROM = Object.freeze({ plan: (id) => `#/plan/${enc(id)}`, check: (id) => `#/review/${enc(id)}`, edit: (id) => `#/edit/${enc(id)}` });

/** Where he came from: one of three screens of this video (never an address out of the link), else the plan. */
export function backOf(from, id) {
  const name = Object.hasOwn(FROM, from) ? from : 'plan';
  return Object.freeze({ href: FROM[name](id), label: W.back[name] });
}

/** Where a page or card line plays now, as the render reads it (showOf in src/content/presenter-actions.js). */
export const showOf = (scene) => (scene.layout ? (scene.layout === 'split' ? 'half' : 'full') : scene.shot === 'cutaway' ? 'full' : 'half');

/** Why nothing about the look can change: { text, href?, words? }, or null. */
function blockOf(id, video, mode) {
  const check = { href: `#/review/${enc(id)}`, words: W.openCheck };
  if (video.locked === 'approved' || video.locked === 'scheduled') return Object.freeze({ text: W.block.ok, ...check });
  if (video.locked === 'uploading') return Object.freeze({ text: W.block.uploading });
  if (video.locked) return Object.freeze({ text: W.block.published });
  if (mode === 'animated') return Object.freeze({ text: W.block.animated });
  if (video.finished) return Object.freeze({ text: W.block.finished, ...check });
  return null;
}

/**
 * The file each choice of presenter would use. For the one on screen now: the file the video names (a photo with none: the one
 * of Settings), and no other. For another: the file a change to it sends (photo of Settings, newest of this video, newest).
 */
function filesOf(id, presenter) {
  const now = presenter.presenter ?? {};
  const usual = presenter.defaults?.photoAssetId;
  const pick = (mode) => {
    const list = presenter.files?.[mode] ?? [];
    const byId = (fileId) => list.find((a) => a.id === fileId) ?? null;
    if (now.mode === mode) return byId(now.assetId) ?? (mode === 'photo' && !now.assetId ? byId(usual) : null);
    return (mode === 'photo' ? byId(usual) : null) ?? list.find((a) => a.content_id === id) ?? list[0] ?? null;
  };
  return Object.freeze({ camera: pick('camera'), photo: pick('photo'), avatar: pick('avatar') });
}

const copiedVoice = (file) => {
  try {
    return JSON.parse(file?.meta_json ?? '{}')?.voice === 'clone';
  } catch {
    return false; // a file's note that cannot be read says nothing about its voice
  }
};

const lineOf = (scene, i) => Object.freeze({
  id: scene.id, n: i + 1, words: scene.narration ?? '', clip: scene.clip, show: showOf(scene),
  card: scene.clip === 'page' || scene.clip === 'motion', moving: MOVING.includes(scene.clip),
});

const NOTHING_KNOWN = Object.freeze({ above: NOTHING_ABOVE, head: null, cutsOut: false, safeTop: 220 }); // of his place

/** From GET presenter, storyboard and cold-open: everything the sheet needs. */
export function screenOf(id, { presenter, plan, cold }) {
  const now = presenter.presenter ?? { mode: 'none' };
  const defaults = presenter.defaults ?? {};
  const mode = now.mode ?? 'none';
  const files = filesOf(id, presenter);
  const has = (m) => m === 'none' || m === mode || Boolean(files[m]) || (m === 'photo' && Boolean(defaults.photoAssetId));
  const lines = Object.freeze((presenter.scenes ?? []).map(lineOf));
  const numberOf = (sceneId) => lines.find((l) => l.id === sceneId)?.n;
  const openers = (cold?.options ?? []).map((o) => ({ id: o.sceneId, n: numberOf(o.sceneId) })).filter((o) => o.n);
  const card = plan?.cardStyle ?? {};
  const his = presenter.his ?? NOTHING_KNOWN;
  const usualY = defaults.focusY ?? 0.4;
  const chosenY = (now.focusY ?? usualY) === usualY ? null : now.focusY; // the number of Setup is no choice of his (place.rule.js framedBy)
  return Object.freeze({
    id,
    versionId: plan?.versionId ?? null,
    laptop: plan?.canWrite === true,
    block: blockOf(id, plan?.video ?? {}, mode),
    mode,
    modes: Object.freeze(MODES.filter(has)),
    files,
    copiedVoice: copiedVoice(files.avatar),
    assetId: now.assetId ?? null,
    his,
    usualY,
    chosenY,
    focusY: chosenY ?? his.head?.faceY ?? usualY,
    ownRoom: now.background ?? null,
    firstRoom: defaults.background ?? 'original',
    ownLook: now.look ?? null,
    firstLook: defaults.look ?? 'original',
    splitOrder: plan?.splitOrder?.now ?? 'faceTop',
    layout: now.layout ?? defaults.cameraLayout ?? 'face',
    presenterHeight: defaults.presenterHeight ?? 820,
    cardStyle: card.chosen ?? 'auto',
    autoCard: STYLE_OF_LABEL[card.autoLabel] ?? 'blue',
    lines,
    coldOpen: cold?.coValue === 'off' ? null : cold?.coValue ?? 'auto',
    coldMode: cold?.mode ?? 'auto',
    suggestion: cold?.suggestion?.sceneId ?? null,
    openers: Object.freeze(openers),
  });
}

/** A video made around his face on the whole screen (only then do half, full and the first second mean anything). */
export const faceFirstAs = (screen, mode) => (mode === 'camera' || mode === 'avatar') && screen.layout === 'face';

/** The line the drawing starts on: the first page or card after the opening line, else his face. */
const startView = (screen) => {
  const line = faceFirstAs(screen, screen.mode) ? screen.lines.find((l) => l.card && l.n > 1) : null;
  return line ? `line:${line.id}` : 'face';
};

export function startDraft(screen) {
  return Object.freeze({ mode: screen.mode, focusY: null, background: null, look: null, splitOrder: null, cardStyle: null, layouts: Object.freeze({}), coldOpen: undefined, view: startView(screen) });
}

/** The look this presenter would have before he chooses one (a video's first camera clip starts with Settings' look). */
const baseLook = (screen, mode) => screen.ownLook ?? (mode === 'camera' && screen.mode !== 'camera' ? screen.firstLook : 'original');

/** The room this presenter would have before he chooses one (only his own clip starts with Settings' choice). */
const baseRoom = (screen, mode) => screen.ownRoom ?? (mode === 'camera' ? screen.firstRoom : 'original');

/** The video as it would look: the draft laid over what it has. */
export function effective(screen, draft) {
  const { mode } = draft;
  return Object.freeze({
    mode,
    focusY: draft.focusY ?? screen.focusY,
    background: draft.background ?? baseRoom(screen, mode),
    look: draft.look ?? baseLook(screen, mode),
    splitOrder: draft.splitOrder ?? screen.splitOrder,
    cardStyle: draft.cardStyle ?? screen.cardStyle,
    card: (draft.cardStyle ?? screen.cardStyle) === 'auto' ? screen.autoCard : draft.cardStyle ?? screen.cardStyle,
    coldOpen: draft.coldOpen === undefined ? screen.coldOpen : draft.coldOpen,
    faceFirst: faceFirstAs(screen, mode),
    showOf: (line) => draft.layouts[line.id] ?? line.show,
  });
}

/** Which choices mean something for this draft. */
export function controlsOf(screen, draft) {
  const now = effective(screen, draft);
  const somebody = now.mode !== 'none';
  return Object.freeze({
    stand: somebody,
    room: now.mode === 'camera',
    look: now.mode === 'camera' && now.background !== 'studio',
    order: somebody,
    lines: somebody && now.faceFirst ? screen.lines.filter((l) => l.card && l.n > 1) : [], // line 1 always opens on his face
    allHalf: somebody && !now.faceFirst,
    first: now.faceFirst,
  });
}

/** What one press would send, without the version: {} when nothing differs from what the video has. */
export function changesOf(screen, draft) {
  const now = effective(screen, draft);
  const can = controlsOf(screen, draft);
  const swapped = draft.mode !== screen.mode;
  const moved = can.stand && draft.focusY !== null && draft.focusY !== screen.focusY;
  const roomed = can.room && draft.background !== null && draft.background !== baseRoom(screen, now.mode);
  const presenter = swapped || moved || roomed
    ? {
      mode: now.mode,
      ...(swapped && now.mode !== 'none' ? { assetId: screen.files[now.mode]?.id ?? null } : {}),
      ...(moved ? { focusY: draft.focusY === screen.usualY ? draft.focusY + 0.001 : draft.focusY } : {}), // exactly the number of Setup would read as no choice
      ...(roomed ? { background: draft.background } : {}),
    }
    : null;
  const layouts = Object.fromEntries(can.lines.filter((l) => draft.layouts[l.id] && draft.layouts[l.id] !== l.show).map((l) => [l.id, draft.layouts[l.id]]));
  return Object.freeze({
    ...(presenter ? { presenter } : {}),
    ...(can.look && draft.look !== null && draft.look !== baseLook(screen, now.mode) ? { look: draft.look } : {}),
    ...(can.order && draft.splitOrder !== null && draft.splitOrder !== screen.splitOrder ? { splitOrder: draft.splitOrder } : {}),
    ...(draft.cardStyle !== null && draft.cardStyle !== screen.cardStyle ? { cardStyle: draft.cardStyle } : {}),
    ...(Object.keys(layouts).length ? { layouts } : {}),
    ...(can.first && draft.coldOpen !== undefined && draft.coldOpen !== screen.coldOpen ? { coldOpen: draft.coldOpen } : {}),
  });
}

export const changed = (screen, draft) => Object.keys(changesOf(screen, draft)).length > 0;

/** True when the press would end his OK on the video, and with it the posts that wait. */
export const endsOk = (check) => Boolean(check?.approvalId) || (check?.waitingPostIds?.length ?? 0) > 0;

/** What the press names so that the server ends exactly the OK and the posts he was asked about, and no others. */
export const namedOf = (check) => (endsOk(check) ? { expectedApprovalId: check.approvalId, expectedWaitingPostIds: check.waitingPostIds } : {});

/** Whether he is asked before the press: something of his ends, or the new video may post itself or cost credits. */
export const asksFirst = (check) => endsOk(check) || Boolean(check?.autoPost) || Boolean(check?.paidVoice);

/** True when the drawing of `view` shows him at all. */
const showsHim = (screen, draft, view) => {
  const now = effective(screen, draft);
  if (now.mode === 'none') return false;
  const line = view.startsWith('line:') ? screen.lines.find((l) => `line:${l.id}` === view) : null;
  return !(line?.card && now.faceFirst && line.n > 1 && now.showOf(line) === 'full');
};

/** True when the drawing of `view` is a half screen. */
const showsHalf = (screen, draft, view) => {
  const now = effective(screen, draft);
  if (view === 'half') return true;
  if (!view.startsWith('line:')) return false;
  const line = screen.lines.find((l) => `line:${l.id}` === view);
  return Boolean(line) && (!now.faceFirst || (line.n > 1 && (line.card ? now.showOf(line) === 'half' : line.moving)));
};

/** The drawing turns to what the choice changes, so that every press is seen at once. */
function viewFor(screen, draft, key) {
  const { view } = draft;
  if (key === 'mode') return 'face';
  if (key === 'coldOpen') return 'first';
  if (key === 'focusY' || key === 'background' || key === 'look') return view !== 'first' && showsHim(screen, draft, view) ? view : 'face';
  if (key === 'splitOrder') {
    if (showsHalf(screen, draft, view)) return view;
    const line = screen.lines.find((l) => showsHalf(screen, draft, `line:${l.id}`));
    return line ? `line:${line.id}` : 'half';
  }
  if (key === 'cardStyle') {
    const line = screen.lines.find((l) => l.clip === 'motion' && l.n > 1);
    return line ? `line:${line.id}` : 'face';
  }
  return view;
}

/** The draft with one choice made. `key`: mode, focusY, background, look, splitOrder, cardStyle, coldOpen. */
export function choose(screen, draft, key, value) {
  const next = { ...draft, [key]: value };
  return Object.freeze({ ...next, view: viewFor(screen, next, key) });
}

export const chooseLine = (draft, lineId, show) => Object.freeze({ ...draft, layouts: Object.freeze({ ...draft.layouts, [lineId]: show }), view: `line:${lineId}` });
export const seeView = (draft, view) => Object.freeze({ ...draft, view });
