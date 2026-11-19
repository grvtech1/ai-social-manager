// presenter/scheduler.js - word -> intent -> pose from the 20-pose Muse rig. Pure (browser + node).
// Rules: a swap every 1.5-2.0 s, landing on a word whose meaning fits; never the same pose twice in a row; a filler
// pose (least recently used) when no word in the window carries an intent. Blinks + mouth track are deterministic.
import { clean } from '../core/beats.js';
import { mulberry32 } from '../core/ease.js';

export const POSES = Object.freeze([
  'arms_crossed', 'arms_wide', 'both_hands_up', 'count_1', 'count_2', 'count_3', 'facepalm', 'finger_lips',
  'hand_on_chin', 'hands_on_head', 'holding_phone', 'laptop', 'open_palms', 'point_up_left', 'point_up_right',
  'point_viewer', 'rest', 'stop', 'thumbs_up', 'wave',
]);

// intent -> candidate poses (first = preferred). Hinglish + English cue words, matched on the clean word.
export const INTENTS = Object.freeze({
  count1: { poses: ['count_1'], words: ['one', '1', 'first', 'ek', 'pehla', 'pehli', 'single'] },
  count2: { poses: ['count_2'], words: ['two', '2', 'second', 'do', 'doosra', 'dusra', 'both'] },
  count3: { poses: ['count_3'], words: ['three', '3', 'third', 'teen', 'teesra', 'tisra'] },
  shock: { poses: ['hands_on_head', 'both_hands_up'], words: ['wow', 'huge', 'crazy', 'insane', 'bawaal', 'gajab', 'whoa', 'shocking', 'unbelievable', 'massive', 'bada', 'bhayankar'] },
  think: { poses: ['hand_on_chin'], words: ['think', 'soch', 'socho', 'why', 'kyun', 'kyu', 'how', 'kaise', 'maybe', 'shayad', 'question', 'sawaal', 'wonder', 'kya'] },
  phone: { poses: ['holding_phone'], words: ['phone', 'comment', 'dm', 'message', 'reel', 'reels', 'instagram', 'app', 'link', 'notification', 'inbox'] },
  laptop: { poses: ['laptop'], words: ['code', 'terminal', 'type', 'typing', 'laptop', 'computer', 'script', 'render', 'build', 'command'] },
  point: { poses: ['point_up_left', 'point_up_right'], words: ['this', 'here', 'yeh', 'ye', 'dekho', 'look', 'see', 'watch', 'above', 'upar', 'screen'] },
  you: { poses: ['point_viewer'], words: ['you', 'your', 'aap', 'aapka', 'aapko', 'tum', 'tumhara', 'apna', 'apni'] },
  stop: { poses: ['stop'], words: ['stop', 'wait', 'ruko', 'dont', 'mat', 'never', 'no', 'nahi', 'hold'] },
  good: { poses: ['thumbs_up'], words: ['done', 'easy', 'good', 'great', 'perfect', 'ready', 'works', 'badhiya', 'free', 'smooth', 'sorted', 'pass'] },
  hello: { poses: ['wave'], words: ['hi', 'hello', 'namaste', 'bye', 'follow', 'welcome', 'hey'] },
  oops: { poses: ['facepalm', 'hands_on_head'], words: ['mistake', 'wrong', 'galat', 'fail', 'failed', 'broken', 'bug', 'oops', 'slow', 'dead'] },
  quiet: { poses: ['finger_lips', 'arms_crossed'], words: ['secret', 'quiet', 'shh', 'chupke', 'hidden', 'private'] },
  open: { poses: ['open_palms', 'arms_wide'], words: ['so', 'matlab', 'basically', 'because', 'kyunki', 'all', 'every', 'sab', 'everything', 'whole', 'poora'] },
  sure: { poses: ['arms_crossed'], words: ['actually', 'real', 'truth', 'honestly', 'sach', 'fact', 'proof', 'measured'] },
});
// priority when two intent words share a window (more specific gestures first)
const PRIORITY = ['count1', 'count2', 'count3', 'shock', 'oops', 'phone', 'laptop', 'stop', 'good', 'hello', 'quiet', 'you', 'think', 'point', 'sure', 'open'];
const FILLERS = ['open_palms', 'point_up_left', 'hand_on_chin', 'arms_crossed', 'point_viewer', 'thumbs_up', 'rest', 'point_up_right', 'wave', 'both_hands_up'];

const WORD_TO_INTENT = (() => {
  const m = new Map();
  for (const name of PRIORITY) for (const w of INTENTS[name].words) if (!m.has(w)) m.set(w, name);
  return m;
})();

export const intentOf = (word) => WORD_TO_INTENT.get(clean(word)) || null;

// can a gap g be split into k+1 swaps, each minGap..maxGap apart? (k fillers in between)
function fillable(g, lo, hi) {
  for (let k = 0; k <= 12; k++) if (g >= lo * (k + 1) - 1e-9 && g <= hi * (k + 1) + 1e-9) return true;
  return false;
}

// filler times between a and b: an even split, each snapped to a word start when that keeps every gap legal
function fillers(a, b, lo, hi, starts) {
  let k = 0;
  while (!((b - a) >= lo * (k + 1) - 1e-9 && (b - a) <= hi * (k + 1) + 1e-9)) k++;
  const out = [];
  let prev = a;
  for (let j = 1; j <= k; j++) {
    const ideal = a + ((b - a) * j) / (k + 1);
    const snap = starts.filter((s) => Math.abs(s - ideal) <= 0.15 && s - prev >= lo && s - prev <= hi && fillable(b - s, lo, hi))
      .sort((x, y) => Math.abs(x - ideal) - Math.abs(y - ideal))[0];
    prev = snap ?? ideal;
    out.push(prev);
  }
  return out;
}

// schedule: [[t, pose, why]] - first entry at t=0. Picks the set of intent words that the 1.5-2.0 s spacing can hit
// (dynamic programming over intent words; forced cues are mandatory), fills the rest with least-recently-used poses.
// opts.cues: [{t, pose}] forced poses (e.g. the CTA's holding_phone).
// Defaults follow the reference (DEEP-ANALYSIS A3): a change about every 1 s (0.8-1.5 s). Poses whose hand covers the
// mouth (talk:false in the rig: facepalm, finger_lips) are left out by default because the mouth must follow the voice.
export const SILENT_POSES = Object.freeze(['facepalm', 'finger_lips']);
const POINTS = ['point_up_left', 'point_up_right'];
const HEAD_X = 740;
// opts.focusAt(t) -> x of the active move's main element (stage px); pointing poses then point toward it
export function schedulePoses(words, dur, { minGap = 0.8, maxGap = 1.5, lead = 0.08, cues = [], start = 'wave', exclude = SILENT_POSES, focusAt = null } = {}) {
  const allowed = POSES.filter((p) => !exclude.includes(p));
  const end = dur - 0.5;
  const nodes = [{ t: 0, kind: 'start', pose: start, w: 0 }];
  for (const w of words) {
    const it = intentOf(w.w);
    if (it && w.t - lead > minGap - 1e-9 && w.t - lead < end) nodes.push({ t: w.t - lead, kind: 'intent', it, word: w.w, w: 1 + (PRIORITY.length - PRIORITY.indexOf(it)) / 100 });
  }
  for (const c of cues) if (c.t > 0 && c.t < end) nodes.push({ t: c.t, kind: 'cue', pose: c.pose, w: 1000 });
  nodes.sort((a, b) => a.t - b.t);
  // DP: best path from start; a cue may not be skipped
  const best = nodes.map(() => -Infinity), from = nodes.map(() => -1);
  best[0] = 0;
  for (let i = 1; i < nodes.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (best[j] > -Infinity && fillable(nodes[i].t - nodes[j].t, minGap, maxGap) && best[j] + nodes[i].w > best[i]) {
        best[i] = best[j] + nodes[i].w; from[i] = j;
      }
      if (nodes[j].kind === 'cue') break;
    }
  }
  // finish: the last chosen node must leave a tail we can fill up to `end` (last swap <= maxGap before the end)
  let last = 0, score = -Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const laterCue = nodes.slice(i + 1).some((n) => n.kind === 'cue');
    if (best[i] > score && !laterCue) { score = best[i]; last = i; }
  }
  const path = [];
  for (let i = last; i >= 0; i = from[i]) { path.unshift(nodes[i]); if (i === 0) break; }
  const starts = words.map((w) => w.t - lead);
  const times = [];
  path.forEach((n, i) => {
    if (i > 0) fillers(path[i - 1].t, n.t, minGap, maxGap, starts).forEach((t) => times.push({ t, kind: 'filler' }));
    times.push(n);
  });
  // after the last word the presenter reacts a little faster (silent tail, e.g. the CTA hold): minGap + 0.1 s
  for (let t = times[times.length - 1].t + minGap + 0.1; t < end; t += minGap + 0.1) times.push({ t, kind: 'filler' });

  const lastUse = new Map(allowed.map((p) => [p, -1e9]));
  const out = [];
  let cur = null;
  const lru = (cands) => cands.filter((p) => p !== cur && lastUse.has(p)).sort((a, b) => lastUse.get(a) - lastUse.get(b))[0];
  for (const n of times) {
    let pose = null, why = n.kind;
    if (n.kind === 'start' || n.kind === 'cue') pose = n.pose;
    else if (n.kind === 'intent') { pose = lru(INTENTS[n.it].poses.filter((p) => allowed.includes(p))); why = `${n.it}:${n.word}`; }
    if (!pose || pose === cur) { pose = lru(FILLERS.filter((p) => allowed.includes(p))) || lru(allowed); why = n.kind === 'intent' ? `filler(${n.word})` : 'filler'; }
    // attention (P2.5): a pointing pose points at the active move (the presenter's head is at x ~740)
    if (focusAt && POINTS.includes(pose)) {
      const side = focusAt(n.t) < HEAD_X + 20 ? 'point_up_left' : 'point_up_right';
      if (side !== cur && allowed.includes(side)) { pose = side; why += ' (toward the move)'; }
      else if (side === cur) { pose = lru(FILLERS.filter((p) => allowed.includes(p) && !POINTS.includes(p))) || pose; why += ' (already pointing)'; }
    }
    out.push([+n.t.toFixed(3), pose, why]);
    lastUse.set(pose, n.t);
    cur = pose;
  }
  return out;
}

// blinks: every 2.6-4.4 s, deterministic from a seed
export function blinkTimes(dur, seed = 7) {
  const r = mulberry32(seed);
  const out = [];
  for (let t = 1.1; t < dur; t += 2.6 + 1.8 * r()) out.push(+t.toFixed(3));
  return out;
}

// mouth shape per frame (indices into X A B C D E F G H = 0..8). Priority: (1) a track built from the voice wav at
// build time (presenter/mouth-from-voice.mjs -> mouth.json; the rebuild_mouth.mjs approach, never `rhubarb --quiet`),
// (2) Rhubarb cues ({mouthCues:[{start,end,value}]}, written with -o), (3) word times for voice-less demos: syllable-like
// shape changes every 2-4 frames inside words (never a 1-frame flicker), closed X between words.
const SHAPE_INDEX = { X: 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8 };
export function mouthTrack(words, dur, { fps = 30, rhubarb = null, frames = null } = {}) {
  const n = Math.ceil(dur * fps) + 2;
  if (Array.isArray(frames) && frames.length) return Array.from({ length: n }, (_, f) => frames[Math.min(frames.length - 1, f)] | 0);
  const m = new Array(n).fill(0);
  if (rhubarb && Array.isArray(rhubarb.mouthCues)) {
    for (const c of rhubarb.mouthCues) {
      const v = SHAPE_INDEX[c.value] ?? 0;
      for (let f = Math.round(c.start * fps); f < Math.min(n, Math.round(c.end * fps)); f++) m[f] = v;
    }
    return m;
  }
  const SEQ = [[3, 2, 4, 2], [5, 3, 2, 6], [4, 3, 5, 2], [3, 6, 2, 4]];
  const HOLD = [3, 2, 3, 4, 2, 3];
  words.forEach((w, i) => {
    const f0 = Math.round(w.t * fps), f1 = Math.round((w.t + w.d) * fps);
    const seq = SEQ[i % SEQ.length];
    let f = f0, k = 0;
    while (f < Math.min(n, f1)) {
      const h = HOLD[(i + k) % HOLD.length];
      for (let j = f; j < Math.min(n, f1, f + h); j++) m[j] = seq[k % seq.length];
      f += h; k++;
    }
  });
  return m;
}

// share of frames with an open mouth (the rebuild_mouth.mjs guard refuses a voiced track under 30%)
export const openShare = (m) => m.filter((v) => v > 0).length / Math.max(1, m.length);

export function distinctPoses(schedule) { return new Set(schedule.map((s) => s[1])).size; }
