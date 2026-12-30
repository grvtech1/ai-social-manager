// "Next: Check" (P1D D8), the pure part: the looks of the lines and the pages that were captured -> a NEW package. Nothing is
// written here and the package it gets is never changed. It reuses the storyboard's applyChoice, so each look goes into the video
// the way the storyboard puts it there:
//   Your face  no b-roll, his face
//   Text card  a big card made of the first words of the line (a line that already shows a card keeps it)
//   Real screen  the page that was captured (a line that already shows a page keeps it; its asset id is the capture, not the preview)
//   AI clip  the clip the preview run made (a line that already shows a clip keeps it); the AI disclosure follows (withLookDisclosures)
//   3D  the saved full-size shot of the line (`masters`, shot-apply.js verifiedMasters), put in the way an AI clip is: the render plays it as a clip
// 3D without such a shot, and Paper drawing without a drawing he chose, cannot go into the video yet: they are refused with a plain sentence, never dropped.
// A 3D, Paper, AI clip or Real screen line on a scene where the render would never play it (his own media, or the opening of a face-first video: shot-blocks.js) is refused first, with the block's sentence.
import { AppError } from '../core/errors.js';
import { applyChoice } from '../content/storyboard-job.js';
import { setBroll, withDisclosures } from '../content/presenter.js';
import { withShow } from '../content/presenter-actions.js';
import { usesAiClips } from '../content/line-facts.js';
import { VIDEO_LOOKS } from './availability.js';
import { LOOKS } from './catalog.js';
import { lookOfPoint } from './from-storyboard.js';
import { blockFor, blocksLook, shotBlocks } from './shot-blocks.js';
import { takesShot } from './shot-manifest.js';

const VALUE_MAX = 24; // motionSchema 'big' value
const SUB_MAX = 80; // motionSchema 'big' sub
const CARD_WORDS = 6; // as the card drawn on the Make screen (frames.js)
const labelOf = (key) => LOOKS.find((l) => l.key === key)?.label ?? key;
const cut = (text, max) => [...text].slice(0, max).join('').trim();

/** '3' | '2 and 3' | '5, 7 and 8'. */
export const listText = (ns) => (ns.length < 2 ? String(ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

/** A line the render would never play its look on (a `block` of shot-blocks.js, on a look that has one). */
const isBlocked = (l) => blocksLook(l.look) && Boolean(l.block);

/**
 * The lines `[{ lineId, n, look }]` whose look has no way into the video yet. A line with no look is not one of them.
 * `masters` = { lineId: the verified saved shot }: a 3D or Paper line that has one of its own is let in (a Paper line only with a drawing he chose), unless it has a `block`
 * ('media' | 'opening', shot-blocks.js: the render would never play that shot). An AI clip or Real screen line with a `block` is refused too: the render would not play its clip or page.
 */
export const unsupportedShots = (lines, masters = {}) => Object.freeze(lines.filter((l) => l.look && (isBlocked(l) || (!VIDEO_LOOKS.includes(l.look) && !(takesShot(l.look) && Object.hasOwn(masters, l.lineId))))));

/** The 3D, Paper, AI clip and Real screen lines that cannot take their look at all, whatever is saved or made for them (shot-blocks.js). */
export const blockedShots = (lines) => Object.freeze(lines.filter(isBlocked));

/** "Shot 3 uses 3D, which cannot go into the video yet. Choose Your face, Text card or Real screen for it." */
function looksMessage(shots) {
  const byLook = new Map();
  for (const s of shots) byLook.set(s.look, [...(byLook.get(s.look) ?? []), s.n]);
  const parts = [...byLook].map(([look, ns]) => `${ns.length === 1 ? `Shot ${ns[0]} uses` : `Shots ${listText(ns)} use`} ${labelOf(look)}, which cannot go into the video yet.`);
  const choices = VIDEO_LOOKS.map(labelOf);
  return `${parts.join(' ')} Choose ${choices.slice(0, -1).join(', ')} or ${choices.at(-1)} for ${shots.length === 1 ? 'it' : 'them'}.`;
}

const SHOT_OF = Object.freeze({ '3d': 'a 3D shot', riso: 'a Paper drawing', clip: 'an AI clip', screen: 'a captured page', recording: 'a screen recording' }); // what the creator would be putting in, by the look of the line
/** The SHOT_OF key of a line: a Real screen line that plays his recording is "a screen recording", not "a captured page". */
const whatOf = (s) => (s.look === 'screen' && s.evidence?.kind === 'recording' ? 'recording' : s.look);

/** What the render would never play (shot-blocks.js), said first: for the 3D lines, then Paper drawing, AI clip and Real screen: his own media, then the opening. The Make screen words the same sentences (strings/en.js block*). */
function blockMessages(shots) {
  return Object.entries(SHOT_OF).flatMap(([look, what]) => {
    const numbers = (block) => shots.filter((s) => whatOf(s) === look && s.block === block).map((s) => s.n);
    const media = numbers('media');
    const opening = numbers('opening');
    const first = numbers('first');
    const demo = numbers('demo');
    return [
      ...(media.length ? [`${media.length === 1 ? `Shot ${media[0]} already shows` : `Shots ${listText(media)} already show`} your own media, so ${what} cannot go in. Choose another look for ${media.length === 1 ? 'it' : 'them'}.`] : []),
      ...(opening.length ? [`Shot ${opening[0]} is the opening, where your face comes first, so ${what} cannot go in there. Choose another look for it.`] : []),
      ...(first.length ? [`Shot ${first[0]} opens the video, and ${what} never does. Choose another look for it.`] : []),
      ...(demo.length ? [`${demo.length === 1 ? `Shot ${demo[0]} is a demo step` : `Shots ${listText(demo)} are demo steps`} and must show the real thing, so ${what} cannot go in. Choose another look for ${demo.length === 1 ? 'it' : 'them'}.`] : []),
    ];
  });
}

export function unsupportedMessage(shots) {
  const blocked = blockedShots(shots);
  const rest = shots.filter((s) => !blocked.includes(s));
  return [...blockMessages(blocked), ...(rest.length ? [looksMessage(rest)] : [])].join(' ');
}

/** The big card of a line: the first words, the head (24 characters at most) as the value, the rest as the line under it. */
export function textMotion(narration) {
  const words = String(narration ?? '').split(/\s+/).filter(Boolean).slice(0, CARD_WORDS);
  let head = [];
  for (const word of words) {
    if (head.length && [...[...head, word].join(' ')].length > VALUE_MAX) break;
    head = [...head, word];
  }
  const value = cut(head.join(' '), VALUE_MAX);
  const rest = cut([...words.join(' ')].slice([...head.join(' ')].length).join(''), SUB_MAX);
  return { type: 'big', value, ...(rest ? { sub: rest } : {}) };
}

/** One refusal for every line that has no captured page: `missing` = [{ lineId, n }]. details.shots = the line ids. */
const noPages = (missing) => new AppError(
  'no_page_for_line',
  `${missing.length === 1 ? `Shot ${missing[0].n} has` : `Shots ${listText(missing.map((m) => m.n))} have`} no captured page to show.`,
  { status: 409, hint: 'Make this shot again, or choose another look for it.', details: { shots: missing.map((m) => m.lineId) } },
);
const isPage = (choice) => choice?.kind === 'page' && typeof choice.assetId === 'string' && choice.assetId.length > 0 && Boolean(choice.page);

const alreadyShows = (scene, look) => lookOfPoint(scene, null).look === look;

/** True when Real screen must bring a captured page onto this scene (it shows another look now). */
export const needsPage = (scene, look) => look === 'screen' && !alreadyShows(scene, look);

/** True when AI clip must bring a made clip onto this scene (it shows another look now). */
export const needsClip = (scene) => !alreadyShows(scene, 'clip');

/** True when this scene shows a page and `page` is a captured page of another asset (the shot was made again). */
export const anotherPage = (scene, look, page) => look === 'screen' && scene.broll?.kind === 'page' && isPage(page) && page.assetId !== scene.broll.assetId;

const isClip = (clip) => typeof clip?.assetId === 'string' && clip.assetId.length > 0;

/** AI clip: the made clip goes in; a line that shows a clip keeps it unless its shot was made again (another asset). `{ noClip }` when it is not made. */
function clipChoiceFor(scene, clip) {
  const shown = alreadyShows(scene, 'clip');
  if (shown) return isClip(clip) && clip.assetId !== scene.broll.assetId ? { ...clip, sceneId: scene.id, kind: 'ai' } : null;
  return isClip(clip) ? { ...clip, sceneId: scene.id, kind: 'ai' } : { noClip: scene.id };
}

/** One refusal for every AI clip line whose clip is not made: `missing` = [{ lineId, n }]. */
const noClips = (missing) => new AppError(
  'no_clip_for_line',
  `${missing.length === 1 ? `Shot ${missing[0].n} has` : `Shots ${listText(missing.map((m) => m.n))} have`} no AI clip to show.`,
  { status: 409, hint: 'Make this shot again, or choose another look for it.', details: { shots: missing.map((m) => m.lineId) } },
);

/** The made AI clip on its line: full screen as a cutaway when it was made 9:16, else in the half-screen window (the layout and shot tail are withShow's, shared with the storyboard clip in storyboard-job applyChoice). */
function putClip(pkg, choice) {
  return setBroll(withShow(pkg, choice.sceneId, choice.show), choice.sceneId, { kind: 'ai', assetId: choice.assetId, prompt: choice.prompt });
}

const applyOne = (pkg, choice) => (choice.kind === 'ai' ? putClip(pkg, choice) : applyChoice(pkg, choice));

/** True when this scene already plays this saved shot (as an AI clip of that asset): the line has nothing to change. */
export const showsMaster = (scene, assetId) => scene?.broll?.kind === 'ai' && scene.broll.assetId === assetId;

/** 3D: the verified saved shot goes in as an AI clip, full screen; a line that already shows this very shot keeps it. (unsupportedShots has refused a 3D line with no shot.) */
const masterChoiceFor = (scene, master) => (showsMaster(scene, master.assetId) ? null : { assetId: master.assetId, prompt: master.prompt, show: master.show, sceneId: scene.id, kind: 'ai' });

/** The storyboard choice that puts `look` on this scene, null when the scene already shows that look, `{ missing }` / `{ noClip }` when its page or clip is not there. */
function choiceFor(scene, look, pages, clips, masters) {
  if (!look) return null;
  if (look === 'clip') return clipChoiceFor(scene, clips[scene.id]);
  if (takesShot(look)) return masterChoiceFor(scene, masters[scene.id]); // 3D, and Paper drawing with a drawing he chose: a saved shot
  // A line that shows a page keeps it, unless its shot was made again and gave ANOTHER capture: then the new picture goes in.
  if (alreadyShows(scene, look)) {
    if (look === 'screen' && pages[scene.id]?.gone === true) return { missing: scene.id }; // the page its shot showed is gone
    return anotherPage(scene, look, pages[scene.id]) ? { ...pages[scene.id], sceneId: scene.id } : null;
  }
  if (look === 'face') return { sceneId: scene.id, kind: 'face' };
  if (look === 'text') return { sceneId: scene.id, kind: 'big', show: 'half', motion: textMotion(scene.narration) };
  const page = pages[scene.id];
  return isPage(page) ? { ...page, sceneId: scene.id } : { missing: scene.id };
}

/**
 * `looks` = [{ lineId, look }]; `pages` = { lineId: the page choice with its capture } for the lines that need one;
 * `clips` = { lineId: { assetId, prompt, show } } for the lines whose AI clip is made (clip-rows.js readyClips).
 * `masters` = { lineId: { assetId, prompt, show } } for the 3D lines whose saved full-size shot is verified (shot-apply.js verifiedMasters).
 * `settings` = the app settings (the layout that decides what opens a face-first video, shot-blocks.js): a look the render would never play on its scene is refused here, whoever calls.
 * -> a new package (the same scene objects where nothing changes). 409 look_unsupported / no_page_for_line / no_clip_for_line.
 */
export function applyLooks({ pkg, looks, pages = {}, clips = {}, masters = {}, settings }) {
  const lookOf = new Map(looks.map((l) => [l.lineId, l.look]));
  const blocks = shotBlocks(pkg, settings);
  const lines = pkg.scenes.map((s, i) => {
    const look = lookOf.get(s.id) ?? null;
    const block = blockFor(pkg, blocks, s.id, look);
    return { lineId: s.id, n: i + 1, look, ...(block ? { block } : {}) };
  });
  const refused = unsupportedShots(lines, masters);
  if (refused.length) throw new AppError('look_unsupported', unsupportedMessage(refused), { status: 409 });
  const choices = pkg.scenes.map((s, i) => choiceFor(s, lines[i].look, pages, clips, masters)).filter(Boolean);
  const missing = lines.filter((l) => choices.some((c) => c.missing === l.lineId));
  if (missing.length) throw noPages(missing);
  const noClip = lines.filter((l) => choices.some((c) => c.noClip === l.lineId));
  if (noClip.length) throw noClips(noClip);
  return choices.reduce(applyOne, { ...pkg });
}

/** True when applying the looks changed no scene (the disclosures follow the scenes, so they would not change either). */
export const sameScenes = (before, after) => JSON.stringify(before.scenes) === JSON.stringify(after.scenes);

/** The disclosures that follow the scenes: the stock credit (the caller reads it for the new package) and AI video clips. */
export const withLookDisclosures = (pkg, { db, stockFootage }) => withDisclosures(pkg, { stockFootage, syntheticVideo: usesAiClips(db, pkg) });
