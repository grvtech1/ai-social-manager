// The entry of the footage-effects engine for Node. It plans, it runs nothing, and it imports nothing of the app.
//
// planFootage({ clip, words, effects, face, busy, colours }) -> { parts, sounds, notes }
//   clip    { frames, presenter = true, cuts: [frame], zooms: [{ startFrame, frames, scale }], pages: [{ startFrame, frames }],
//             splits: [{ startFrame, frames }], soundFrames: [frame], grain? } of the finished video. cuts = first frame of a
//             new picture; zooms = the automatic zoom already in the presenter picture; pages = full-screen pages;
//             grain = noise of the camera picture (standard deviation, 0..1).
//   words   [{ takeId, index, sceneId, start, end, stress? }] as the video plays them, in seconds (placeWords' result).
//   effects editSettings.effects.   face { x, y } where his eyes are, fractions of the picture.
//   busy    [{ what, startFrame, frames }] things on screen that no effect may cover.
//   colours { red?, navy?, yellow? } his inks as '#RRGGBB' (defaults in core/plan.js).
//   For the printed effects the app adds to an effect of the list (never stored by the engine):
//     effect.page { ref, width, height }        the page picture it is on
//     effect.box  { passage?, words: [box] }    px of that page; without a page, px of the 1080 x 1920 picture.
//                                               A word box is as high as its text.
//   and, for marks and stamps on the picture itself, clip.zones and clip.him (core/rules.js coverProblem).
//   sounds  [{ id, cue, frame, level }]   notes [{ id, effect, drawn, message, nearestCut? }]
//
// PART: one scene, drawn by runtime/ in the browser. All frames are whole frames of the video at 30 a second.
//   { id,                  the effects in it, joined with '+'
//     hook,                'under': laid on the presenter picture, under the cards. 'over': laid on the joined picture.
//     startFrame, frames,  part frame k (0..frames-1) is laid on video frame startFrame + k
//     inputs,              pictures by role, never a path: { a, b? } each { role, first, count, holdLast | holdFirst }.
//                          On part frame k an input shows video frame sourceFrame(part, 'a' | 'b', k) of its role's
//                          picture: startFrame + k, kept inside first .. first + count - 1.
//     scene,               plain JSON, read only by the runtime
//     moments,             the most moments one frame may be drawn at (fewer when it moves slowly, 1 when still)
//     sounds,              [{ cue, frame, level }] frame = frame of the video
//     notes }              sentences about this part
//   A part with a page close-up also has inputs.page { role: 'page', ref, box } (the passage): not a video. The host
//   loads that picture and hands it to load(part, { page }); frames the page covers need no other picture.
//   A part with scene.stamps or scene.tags needs the bytes of assets/fonts/Inter_800ExtraBold.ttf: load(part, { font }).
//
// Worked example. clip { frames: 450, cuts: [300] }, one Zoom in on a word from 3.0 s to 3.2 s and one Whip on a word at
// 9.9 s (test/footage-fx-plan.test.js holds it) gives these two parts (scenes left out):
//   { id: 'fx1', hook: 'under', startFrame: 82, frames: 48, moments: 32, sounds: [], notes: [],
//     inputs: { a: { role: 'presenter', first: 82, count: 48, holdLast: false } } }
//   { id: 'fx2', hook: 'over', startFrame: 294, frames: 12, moments: 64, sounds: [{ cue: 'whoosh', frame: 300, level: 1 }],
//     notes: [], inputs: { a: { role: 'joined', first: 294, count: 6, holdLast: true },
//                          b: { role: 'joined', first: 300, count: 6, holdFirst: true } } }
import { planFootage as plan } from './core/plan.js';
import { EFFECTS } from './registry.js';

export { sourceFrame } from './core/frames.js';
export { ENGINE_VERSION } from './version.js';

export const planFootage = (input) => plan(input, EFFECTS);
