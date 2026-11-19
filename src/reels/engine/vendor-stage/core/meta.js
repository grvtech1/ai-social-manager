// core/meta.js - out/reel-meta.json: one row of facts per render for the scoreboard (qc/scoreboard.mjs). Pure.
// Written by render/render.mjs from report.json; qc/gates.mjs merges the gate numbers in, render/finalize.mjs the
// loudness. No analysis here: what the reel IS, so views can later be joined against it.

export const META_VERSION = 1;

// shots on screen in [a, b): move names in order (a shot counts when it starts before b and ends after a)
const onScreen = (shots, a, b) => shots.filter((s) => s.t0 < b && s.t1 > a).map((s) => s.move);

export function metaFrom(report, { date = null } = {}) {
  const shots = report.shots || [];
  const uses = shots.reduce((acc, s) => ({ ...acc, [s.move]: (acc[s.move] || 0) + 1 }), {});
  const poses = report.poses || [];
  const poseUses = poses.reduce((acc, p) => ({ ...acc, [p[1]]: (acc[p[1]] || 0) + 1 }), {});
  const c = report.captions || {};
  return {
    v: META_VERSION,
    reel_id: report.id, date, dur: report.dur, fps: report.fps,
    hook_variant: report.hookVariant || null,
    first_move: shots[0] ? shots[0].move : null,                  // the object on screen in frame 0
    first3s_moves: onScreen(shots, 0, 3),
    hero: shots.filter((s) => s.hero).map((s) => ({ move: s.move, t: s.t0 })),
    shots: shots.length, moves: uses, distinct_moves: Object.keys(uses).filter((m) => m !== 'cta').length,
    chapters: (report.chapters || []).map((ch) => ({ t: ch.t, theme: ch.theme, kicker: ch.kicker })),
    poses: { distinct: report.distinctPoses ?? Object.keys(poseUses).length, swaps: poses.length, uses: poseUses },
    captions: { screens: c.screens, mean_words: c.meanWords, max_words: c.maxWords, median_interval: c.medianInterval, accent_share: c.accentShare },
    stage_gap: report.lint ? report.lint.maxGap : null,
    accent: report.accent || null, keyword: report.keyword || null,
    words_method: report.wordsMethod || null, mouth_open: report.mouthOpen ?? null,
    hook: report.hook || null, retention: report.retention || null, save_card: report.saveCard || null, loop: report.loop || null,
    gates: null, loudness: null,
  };
}

// gates.json -> {pass, video, size, rows: {name: {ok, value}}}
export function gatesBlock(g) {
  return {
    pass: !!g.pass, size: g.info ? `${g.info.w}x${g.info.h}` : null,
    rows: Object.fromEntries((g.gates || []).map((r) => [r.name, { ok: !!r.ok, value: r.value }])),
  };
}

export function withGates(meta, g) { return { ...meta, gates: gatesBlock(g) }; }
export function withLoudness(meta, l) { return { ...meta, loudness: { I: l.I, TP: l.TP, LRA: l.LRA, ok: !!l.ok } }; }
