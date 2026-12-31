// A made-up 20 s clip of Hinglish and English captions, broken as the video breaks them, and a reader of the caption file (ASS) the looks write:
// what stands on screen at a frame and where, with each rise and tilt, so a test can hold the burned file itself to the rules. Not a test file.
import { buildAss, captionLimits, pointCues, timeWords } from '../src/media/captions.js';
import { defaultSettings } from '../src/core/settings.js';
import { widthOf } from '../public/v5/features/edit/capfx/layout.js';

export const FPS = 30;
export const FRAME = Object.freeze({ w: 858, captionBottom: 1450 });
const SENTENCES = [
  ['Aaj hum dekhenge ki paise wapas kaise milenge.', 0, 3.4],
  ['Phone mein yeh setting turant band karo.', 3.4, 3],
  ['Warna ₹500 ka fine aur 50% extra charge lagega!', 6.4, 3.6],
  ['ChatGPT se poochho, galat link kabhi mat kholo.', 10, 3.6],
  ['Extraordinarily complicated passwords are not necessarily safer.', 13.6, 3.4],
  ['Save this video and share it with your family.', 17, 3],
];

/** Settings under which a video is made as it was before the moving looks: for a test that reads the plain captions on the player. */
export const beforeTheLooks = (settings) => ({ ...settings, production: { ...settings.production, captions: { ...settings.production.captions, highlightStyle: 'none' } } });

export function settingsFor(style, captions = {}) {
  const s = defaultSettings();
  return { ...s, production: { ...s.production, captions: { ...s.production.captions, highlightStyle: style, ...captions } } };
}

export const clipCues = (settings = settingsFor('paper'), frame = FRAME) => SENTENCES.flatMap(([text, start, seconds]) => pointCues([timeWords(text, start, seconds)], captionLimits(settings, frame), start + seconds));

export function burned(style, { captions = {}, cue = {}, cues = null, frame = FRAME, ...options } = {}) {
  const settings = settingsFor(style, captions);
  const list = (cues ?? clipCues(settings, frame)).map((c) => ({ ...c, ...cue }));
  return { cues: list, ...buildAss(list, { settings, frame, ...options }) };
}

const seconds = (stamp) => stamp.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
const nums = (text) => text.split(',').map(Number);

/** The events of the moving looks: { layer, from, to, path, x, y, rise, turn, org, fill, text, size, points, wipe, spring }. */
export function eventsOf(ass) {
  return ass.split('\n').filter((l) => l.startsWith('Dialogue: ') && l.split(',')[3] === 'Fx').map((line) => {
    const parts = line.split(',');
    const all = parts.slice(9).join(',');
    const tags = all.slice(1, all.indexOf('}'));
    const rest = all.slice(all.indexOf('}') + 1);
    const move = tags.match(/\\move\(([^)]*)\)/);
    const pos = move ? nums(move[1]).slice(2, 4) : nums(tags.match(/\\pos\(([^)]*)\)/)[1]);
    const path = tags.includes('\\p1');
    const size = Number(tags.match(/\\fs(\d+)/)?.[1] ?? 0);
    const points = path ? [...rest.slice(0, rest.indexOf('{')).matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]) : [];
    const colour = tags.match(/\\c&H([0-9A-F]{6})&/)[1];
    return {
      layer: Number(parts[0].slice('Dialogue: '.length)), from: seconds(parts[1]), to: seconds(parts[2]), path, x: pos[0], y: pos[1],
      rise: move ? nums(move[1])[1] - nums(move[1])[3] : 0, anchor: Number(tags.match(/\\an(\d)/)[1]),
      turn: Number(tags.match(/\\frz(-?[\d.]+)/)?.[1] ?? 0), org: tags.match(/\\org\(([^)]*)\)/) ? nums(tags.match(/\\org\(([^)]*)\)/)[1]) : null,
      fill: `#${colour.slice(4, 6)}${colour.slice(2, 4)}${colour.slice(0, 2)}`, text: path ? '' : rest, size, points,
      wipe: /\\clip\(/.test(tags), spring: /\\fscx/.test(tags), alpha: tags.match(/\\1a&H([0-9A-F]{2})&/)?.[1] ?? '00', raw: tags,
    };
  });
}

/** What is on screen at frame k: libass shows an event while its start is at or before the frame and its end after it. */
export const atFrame = (events, k) => { const ms = Math.floor((k * 1000) / FPS); return events.filter((e) => Math.round(e.from * 1000) <= ms && ms < Math.round(e.to * 1000)); };

const turned = ([x, y], e) => {
  if (!e.turn) return [x, y];
  const [a, [ox, oy]] = [(e.turn * Math.PI) / 180, e.org]; // counted up to the left, with y running down
  return [ox + (x - ox) * Math.cos(a) + (y - oy) * Math.sin(a), oy - (x - ox) * Math.sin(a) + (y - oy) * Math.cos(a)];
};

/** The box round everything an event draws, at rest and at the start of its rise: { left, right, top, bottom }. */
export function extent(e) {
  let corners;
  if (e.path) corners = e.points.map(([x, y]) => [e.x + x, e.y + y]);
  else {
    const spacing = Number(e.raw.match(/\\fsp(\d+)/)?.[1] ?? 0);
    const w = widthOf(e.text, e.size, spacing) - spacing;
    const [left, low] = e.anchor === 5 ? [e.x - w / 2, e.y + e.size / 2] : [e.x, e.y];
    const base = low - (e.size * 660) / 2929;
    corners = [[left, base - (e.size * 1600) / 2929], [left + w, base - (e.size * 1600) / 2929], [left, low], [left + w, low]];
  }
  const all = corners.flatMap(([x, y]) => (e.rise ? [turned([x, y], e), turned([x, y + e.rise], e)] : [turned([x, y], e)]));
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
