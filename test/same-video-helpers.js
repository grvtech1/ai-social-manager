// A made-up talk as the finished video has it (finished) and as the player of the Edit screen shows it (onPage). Both are the app's own code: the join cuts the pauses on the
// sound (planStoryJoin) and the render makes its captions from the words it joined (videoCaptions); the page has the join's plan as its clock (editor-plan.js, plan.model.js).
import { baseProject } from './edit-diff-helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { joinedCaptionWords, shownWords } from '../src/content/caption-words.js';
import { planTold } from '../src/content/editor-plan.js';
import { planStoryJoin, storyPlan } from '../src/content/story-plan.js';
import { captionLimits } from '../src/media/captions.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { faceCaptionZone } from '../src/media/face-caption-zone.js';
import { measure } from '../src/media/fonts.js';
import { withJoinCuts } from '../src/media/render.js';
import { captionWords, videoCaptions } from '../src/media/shown-words.js';
import { layoutFrame } from '../src/media/slides.js';
import { punchBoundaries, punchRanges } from '../src/media/split.js';
import { evenLines } from '../public/v5/features/edit/cap.breaks.js';
import { captionCues, linesOf } from '../public/v5/features/edit/cap.cues.js';
import { captionRows, captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot } from '../public/v5/features/edit/cap.sample.js';
import { outputClock, videoOrder } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';

export const TAKE = 'tk_talk';
const BETWEEN = 1.1; // seconds between two sentences
export const textOf = (words) => words.map((w) => w.text).join(' ');

/** { words: [{ text, start, end }] as the recogniser wrote them, levels: the sound (10 ms), seconds }. "zyada~jyada": the script's word, and how it was heard. */
export function recorded(talk) {
  const words = [];
  const sounds = [];
  let t = 0.6;
  for (const token of talk.flat().join(` |${BETWEEN} `).split(' ')) {
    if (token[0] === '|') {
      const [, pause, rings = '0'] = token.match(/^\|([\d.]+)([+-][\d.]+)?$/);
      sounds.at(-1)[1] += Number(rings);
      t += Number(pause) - 0.04;
      continue;
    }
    const heard = token.split('~').at(-1);
    const seconds = 0.12 + heard.length * 0.035;
    words.push({ text: heard, start: t, end: t + seconds });
    sounds.push([t, t + seconds]);
    t += seconds + 0.04;
  }
  const seconds = Math.ceil(t + 1);
  const levels = new Float64Array(seconds * 100).fill(-60);
  for (const [from, to] of sounds) levels.fill(-20, Math.round(from * 100), Math.round(to * 100));
  return { words, levels, seconds };
}

/** The same talk in several recordings: sentence after sentence in turn. */
export const inTakes = (talk, count) => Array.from({ length: count }, (_, k) => ({ id: `${TAKE}_${k}`, ...recorded([talk.flat().filter((_s, i) => i % count === k)]) }));

/** The made-up video of a talk; edit(pkg, words): his changes, the words of the first recording; as: the recording, or several of them, when it is not made up from the talk. */
export function video(talk, edit = (pkg) => pkg, as = recorded(talk)) {
  const takes = [as].flat().map((take) => ({ id: TAKE, ...take }));
  const [{ words }] = takes;
  const db = freshDb('cap-same-video');
  const settings = settingsFor(db);
  const base = baseProject().package;
  const scenes = talk.map((sentences, i) => {
    const { broll: _b, shot: _s, ...rest } = base.scenes[i];
    return { ...rest, layout: 'face', beats: [], narration: sentences.join(' ').replace(/ \|\S+|~\S+/g, '') };
  });
  const { editSettings: _e, ...rest } = base;
  const planned = storyPlan({ scenes, takes: takes.map((t) => ({ id: t.id, words: t.words })) });
  const pkg = edit({ ...rest, scenes, takePlan: { ...planned, madeAt: nowIso(), by: 'test' } }, words);
  return { db, settings: withEditSettings(settings, pkg), pkg, takes, words };
}

/** What the finished video burns: { cues: [{ from, to, words: [{ text, from, to }], lines: [text] }], seconds, plan: the join's, as the page is told it }. */
export async function finished({ db, settings, pkg, takes }) {
  const takeRows = Object.fromEntries(takes.map(({ id, seconds }) => [id, { id, path: `${id}.mp4`, original_name: 'talk.mp4', meta: { takeLook: { seconds } } }]));
  const recording = (id) => takes.find((t) => t.id === id || `${t.id}.mp4` === id);
  const { edit, geometry } = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: (row) => ({ words: recording(row.id).words }), levelsOf: async (file) => recording(file).levels, shiftOf: async () => 0 });
  const joined = joinedCaptionWords({ db, pkg, joinedFrom: { engine: 'lines', ...geometry, lines: edit.lines }, words: edit.words });
  const bounds = [0, ...edit.markers, edit.seconds];
  const timings = pkg.scenes.map((s, i) => ({ sceneId: s.id, narration: s.narration, start: bounds[i], end: bounds[i + 1], speech: bounds[i + 1] - bounds[i] }));
  const shown = captionWords({ timing: { scriptWords: joined.words, onScreen: joined.onScreen }, words: null }, pkg.scenes);
  const { settings: zone } = faceCaptionZone(settings, { face: true, faceMeasured: false });
  const limits = captionLimits(zone, layoutFrame(zone));
  const cues = videoCaptions({ timings, shown, onScreen: joined.onScreen, lookOf: () => ({ limits }), layouts: [] })
    .map(({ start, end, text, wordTimes }) => ({ from: start, to: end, words: text.split(' ').map((word, i) => ({ text: word, from: wordTimes[i].start, to: wordTimes[i].end })) }))
    .map((cue) => ({ ...cue, lines: evenLines(cue.words, limits).map(textOf) })); // as buildAss
  const plan = planTold(edit, shownWords(db, pkg, { edit, geometry }, Object.fromEntries(takes.map((t) => [t.id, t.words]))));
  const total = edit.seconds;
  const zoomed = punchRanges(punchBoundaries(timings.map((x) => x.start), withJoinCuts([], null, null, edit.cuts)), total)
    .map(([a, b]) => [Math.ceil(a * 30 - 1e-6), Math.floor(b * 30 + 1e-6) + 1]); // the frames that ffmpeg's between(t, a, b) shows (split.js jumpZoom)
  return { cues, seconds: total, plan, zoomed };
}

/** What the player of the Edit screen shows: the same shape. plan: the join's own (finished()); without it the page's estimate. */
export function onPage({ settings, pkg, takes }, { plan } = {}) {
  const editor = { project: { package: pkg }, takes, captionLines: captionLinesFor(pkg, Object.fromEntries(takes.map((t) => [t.id, t.words]))) };
  const s = screenState({ detail: {}, editor, settings, takes: { takes: takes.map(({ id, seconds }) => ({ id, url: `/files/${id}.mp4`, seconds })), pauses: { face: settings.aiEdit.pauseScale }, speed: settings.aiEdit.speed, ...(takes.length > 1 ? { roll: { state: 'failed', takes: [] } } : {}) } });
  const { roll = null } = s.take;
  const doc = buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules, captionLines: s.captionLines });
  const rows = captionRows(doc, s.captionLines);
  const look = captionStyle(pkg, settings);
  const clock = plan ? planClock(plan, doc, roll) : outputClock(doc, { rules: s.rules, speed: s.speed, order: videoOrder(doc, s.pkg.takePlan) });
  const [width, { room }] = [(text) => measure(text, look.size, 800), captionSpot(pkg, settings)];
  const cues = captionCues(doc, rows, look, { clock, width, room }).filter((c) => c.words.length).map((c) => ({ ...c, lines: linesOf(c.words, width, room).map(textOf) }));
  const { clip } = previewPlan({ planFootage: () => ({ parts: [], notes: [] }), effects: {} }, { doc, clock, pkg: s.pkg, settings }, []);
  return { cues, seconds: clock.end, zoomed: clip.zooms.map((z) => [z.startFrame, z.startFrame + z.frames]) };
}
