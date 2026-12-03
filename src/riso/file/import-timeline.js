// Port of tools/app/riso-import-timeline.mjs into the app.
// Converts a Riso stage voice timeline + clips definition into the import stage timeline
// that import-package.js (make_import.py) needs.
//
// Input  stage: stage/timeline.json  { lines: [{n, s, e},...], words: [{w, s, line},...], dur, source }
// Input  def:   import/clips.json    { clips: { c1: [1,2,3], ... }, cover: 4.2 }
// Output the import stage timeline:  { fps, dur, caps, clips: { c1:{a,b},...}, ev:{cover} }
//
// Throws Error on any constraint violation (never exits; callers report the message).

const FPS = 30;

/**
 * Convert a stage voice timeline and a clips definition into an import stage timeline.
 * Pure function. Does not read or write files.
 * @param {object} stage - Parsed stage/timeline.json
 * @param {object} def   - Parsed import/clips.json
 * @returns {{ fps:number, dur:number, caps:Array, clips:object, ev:object }}
 */
export function convert(stage, def) {
  const lineAt = new Map((stage.lines ?? []).map((l) => [l.n, l]));

  const groups = Object.entries(def.clips).map(([cid, ns]) => {
    const lines = ns.map((n) => {
      const l = lineAt.get(n);
      if (!l) throw new Error(`clip ${cid}: no line ${n} in the stage timeline`);
      return l;
    });
    return { cid, start: Math.min(...lines.map((l) => l.s)) };
  }).sort((x, y) => x.start - y.start);

  const used = Object.values(def.clips).flat();
  const unused = (stage.lines ?? []).filter((l) => !used.includes(l.n)).map((l) => l.n);
  if (unused.length) throw new Error(`lines ${unused.join(', ')} are in no clip`);

  if (new Set(used).size !== used.length) throw new Error('a line appears in two clips');

  const clips = Object.fromEntries(groups.map((g, i) => [g.cid, {
    a: i === 0 ? 0 : g.start,
    b: i === groups.length - 1 ? stage.dur : groups[i + 1].start,
  }]));

  const caps = (stage.lines ?? []).map((l) => ({
    a: l.s,
    b: l.e,
    words: (stage.words ?? []).filter((w) => w.line === l.n).map((w) => ({ w: w.w, t: w.s })),
  })).filter((cap) => cap.words.length > 0);

  if (!(Number.isFinite(def.cover) && def.cover >= 0 && def.cover < stage.dur)) {
    throw new Error(`cover ${def.cover} is not inside the video (dur=${stage.dur})`);
  }

  return { fps: FPS, dur: stage.dur, caps, clips, ev: { cover: def.cover } };
}
