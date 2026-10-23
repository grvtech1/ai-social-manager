// Pure functions for detecting static stretches in a finished render (critic.static_stretch, C7).
// "Static stretch" = a gap between visual changes long enough that viewers notice nothing is happening.
// Every visual event the render records is counted: scene starts, card reveals, jump cuts, split-window
// and overlay start/end, the opening title end, and the cold open (added by another agent in this PR).
// No file I/O; all inputs come from the render's timings_json.

// The depth title (hook line behind your head) stays this long at most; matches render.js.
const HOOK_TITLE_SECONDS = 5;

/**
 * All absolute times (seconds) at which the picture changes in a render, sorted ascending.
 * Each time is rounded to 3 decimal places; non-finite values are ignored.
 *
 * Sources, in order:
 *   - scenes[i].start  (every scene start is a new picture)
 *   - scenes[i].start + reveals[k]  (card reveals are relative to scene start)
 *   - cutTimes[]  (jump cuts from tighten.js / the presenter)
 *   - For split or overlay scenes (layout==='split', clip==='page'|'motion'|'ai'):
 *       scenes[i].end is also an event (the window / overlay closes)
 *   - hookTitle.end when the field is present, else min(scenes[0].end, 5) when depthTitle is true
 *   - coldOpen.start and coldOpen.end (added by another agent in this PR; tolerated if absent)
 *
 * Any field that is absent is silently skipped.
 */
export function visualChangeEvents(timings) {
  const events = new Set();
  const add = (t) => {
    if (Number.isFinite(t) && t >= 0) events.add(Math.round(t * 1000) / 1000);
  };

  for (const sc of timings?.scenes ?? []) {
    add(sc?.start);
    // Card reveals are stored relative to their scene start
    for (const r of sc?.reveals ?? []) add((sc.start ?? 0) + r);
    // Layout changes and overlay clips: closing time is a visual event too
    if (sc?.layout === 'split' || ['page', 'motion', 'ai'].includes(sc?.clip)) {
      add(sc?.end);
    }
  }

  for (const t of timings?.cutTimes ?? []) add(t);

  // Opening title (depth title behind his head): another agent may store hookTitle.{start,end};
  // otherwise infer from depthTitle + scene 0's end, capped at HOOK_TITLE_SECONDS.
  if (timings?.hookTitle?.end != null) {
    add(timings.hookTitle.start ?? 0);
    add(timings.hookTitle.end);
  } else if (timings?.depthTitle) {
    const s0 = timings?.scenes?.[0];
    if (s0) add(Math.min(s0.end ?? 0, HOOK_TITLE_SECONDS));
  }

  // Cold open: another agent stores timings.coldOpen = { start, end, sceneId } in this PR.
  if (timings?.coldOpen) {
    add(timings.coldOpen.start);
    add(timings.coldOpen.end);
  }

  // What the render itself put on screen (recorded since Bundle 2): pop-ups, overlays coming in and
  // going out inside a point, split windows, punch-ins. Older renders lack it and keep the events above.
  for (const t of timings?.visualEvents ?? []) add(t);

  return [...events].sort((a, b) => a - b);
}

/**
 * Stretches of no visual change: [{ start, end, durationS }], longest first.
 * Gaps between consecutive events (including from 0 to the first event, and from the last
 * event to `total`) are all stretches when their duration is > 0. A stretch inside a `moving`
 * window ([a, b]: moving footage on screen, a split clip or a video overlay) is not still, so it
 * is left out (the window's ends are events, so a stretch is wholly inside one or outside all).
 */
export function staticStretches(events, total, { moving = [] } = {}) {
  if (!total || total <= 0) return [];
  // Build boundary list: 0, all events in (0, total), total
  const boundaries = [0, ...events.filter((t) => t > 0 && t < total), total].sort((a, b) => a - b);
  const inMotion = (mid) => moving.some(([a, b]) => mid > a && mid < b);
  const stretches = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    const durationS = Math.round((end - start) * 1000) / 1000;
    if (durationS > 0 && !inMotion((start + end) / 2)) stretches.push({ start, end, durationS });
  }
  return stretches.sort((a, b) => b.durationS - a.durationS);
}

// Footage that moves by itself: a point whose clip is one of these is not still while it plays.
const MOVING_CLIPS = new Set(['stock', 'recording', 'ai', 'page', 'motion']);

/** Windows ([a, b]) with moving footage on screen: what the render recorded, else each such point's span. */
export function movingWindowsOf(timings) {
  if (Array.isArray(timings?.movingWindows)) return timings.movingWindows;
  return (timings?.scenes ?? [])
    .filter((sc) => MOVING_CLIPS.has(sc?.clip) && Number.isFinite(sc.start) && Number.isFinite(sc.end))
    .map((sc) => [sc.start, sc.end]);
}

/**
 * The first visual change strictly after 0.3 s, or undefined when there is none.
 * Changes at exactly 0.3 s or earlier are part of the opening, not a "new" visual.
 */
export function firstChange(events) {
  return events.find((t) => t > 0.3);
}

/**
 * The picture changes an edit plans before it is encoded (seconds, sorted, no repeats): each point's
 * start and card reveals (`scenes`: render timings, reveals relative to the start), the jump cuts,
 * every overlay ({ start, end }) and pop-up coming in and going out, split windows ([a, b]) opening
 * and closing, and the opening title's span. render.js records them as timings.visualEvents, and auto
 * punch-in fills the still stretches between them.
 */
export function plannedEvents({ scenes = [], cutTimes = [], overlays = [], pops = [], windows = [], title = null } = {}) {
  const all = [
    ...scenes.flatMap((sc) => [sc.start, ...(sc.reveals ?? []).map((r) => sc.start + r)]),
    ...cutTimes,
    ...overlays.flatMap((o) => [o.start, o.end]),
    ...pops.flatMap((p) => [p.start, p.end]),
    ...windows.flat(),
    ...(title ? [title.start, title.end] : []),
  ];
  return [...new Set(all.filter((t) => Number.isFinite(t) && t >= 0).map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
}

// A pause this long before a word starts a new phrase (a transcript may carry no punctuation).
const PHRASE_GAP = 0.3;
const SENTENCE_END = /[.?!।]["')\]]*$/;

/**
 * Where each spoken sentence starts, in seconds, sorted: per point, the first word, a word after a
 * full stop, question mark or danda, or a word after a pause of PHRASE_GAP, when `wordsOf(i)` gives
 * that point's words with their times in the video ({ text, start, end? }); else the point's
 * sentences spread over it by word count.
 */
export function sentenceStarts(scenes, wordsOf = () => null) {
  const out = [];
  for (const [i, sc] of (scenes ?? []).entries()) {
    const words = wordsOf(i);
    if (words?.length) {
      words.forEach((w, k) => {
        const prev = words[k - 1];
        // A pause counts only where the previous word's end is known.
        const paused = Number.isFinite(prev?.end) && w.start - prev.end >= PHRASE_GAP;
        if (!prev || SENTENCE_END.test(String(prev.text ?? '')) || paused) out.push(w.start);
      });
      continue;
    }
    const counts = String(sc.narration ?? '').split(/(?<=[.?!।])\s+/).map((p) => p.split(/\s+/).filter(Boolean).length).filter(Boolean);
    const all = counts.reduce((a, b) => a + b, 0);
    let before = 0;
    for (const n of counts) {
      out.push(sc.start + (before / all) * (sc.end - sc.start));
      before += n;
    }
  }
  return [...new Set(out.filter(Number.isFinite).map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
}

// A safety cap on punch-ins added to one video (a 3-minute talk with no other change needs ~40).
const MAX_AUTO_PUNCHES = 60;

/**
 * Auto punch-in (P3.2, Setup → production.autoPunchIn, off by default): the times at which his face
 * reframes inside each still stretch longer than `minStretch`, so the picture changes at least that
 * often. Each one sits at a sentence start (mid-sentence a reframe reads as a glitch), at least
 * `minShot` from every other change (split.js MIN_SHOT), never inside a `covered` window where a
 * full overlay hides his face, and none inside `moving` footage (not a still stretch). The longest
 * stretch is split first, at the start nearest its middle.
 * `events` are the picture's changes (seconds), `sentenceStarts` the spoken sentence starts.
 */
export function punchInTimes(events, total, sentenceStarts, { minStretch = 4, minShot = 1.4, covered = [], moving = [] } = {}) {
  if (!total || total <= 0) return [];
  const ms = (t) => Math.round(t * 1000) / 1000;
  const hidden = (t) => covered.some(([a, b]) => t >= a && t <= b);
  const starts = [...new Set(sentenceStarts.filter(Number.isFinite).map(ms))].filter((t) => !hidden(t));
  const added = [];
  while (added.length < MAX_AUTO_PUNCHES) {
    const pick = staticStretches([...events, ...added], total, { moving })
      .filter((s) => s.durationS > minStretch)
      .map((s) => {
        const mid = (s.start + s.end) / 2;
        return starts
          .filter((t) => t >= s.start + minShot && t <= s.end - minShot)
          .reduce((best, t) => (best == null || Math.abs(t - mid) < Math.abs(best - mid) ? t : best), null);
      })
      .find((t) => t != null);
    if (pick == null) break;
    added.push(pick);
  }
  return added.sort((a, b) => a - b);
}
