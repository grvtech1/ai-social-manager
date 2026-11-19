// meta.mjs - reel-meta.json for an R3 render in the Stage schema (META_VERSION 1, vendor-stage/core/meta.js metaFrom), so R3 and Stage reels sit on ONE
// scoreboard (vendor-stage/qc/scoreboard.mjs) and views can be read per feature. Pure: metaFromR3(S, opts) -> object. No analysis: what the reel IS + the
// numbers pace-check measured. R3 has no "moves": a beat's scene id stands in for the Stage move name. Extra R3 fields: engine "r3", hero3d_first, fps.
import { poseSchedule, specFps, specDuration } from './spec.mjs';
import { BAR_V2_VERSION } from '../bar-v2.mjs';

export const META_VERSION = 1;
const r = (x, d) => (typeof x === 'number' && Number.isFinite(x) ? +x.toFixed(d) : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const themeAt = (beats, t) => (beats.find((b) => t >= b.a - 1e-9 && t < b.b - 1e-9) || beats[beats.length - 1] || {}).theme || null;

/** opts { reelId, date (YYYY-MM-DD or ISO), qc (pace-check result: {rows, loop, hook, loudness, pass, info}), lintV2 (lintV2() result), mouthOpen (0..1) } */
export function metaFromR3(S, { reelId, date = null, qc = null, lintV2 = null, mouthOpen = null } = {}) {
  const raw = S.raw, beats = raw.beats || [];
  const uses = beats.reduce((acc, b) => ({ ...acc, [b.scene]: (acc[b.scene] || 0) + 1 }), {});
  const sched = poseSchedule(beats.map((b) => ({ ...b, pose: b.pose || 'rest' })));
  const poseUses = sched.reduce((acc, p) => ({ ...acc, [p[1]]: (acc[p[1]] || 0) + 1 }), {});
  const heads = beats.map((b) => b.headline?.words || []).filter((w) => w.length);
  const words = heads.flat();
  const hookRows = lintV2 ? lintV2.rows.filter((x) => x.group === 'hook') : null, retRows = lintV2 ? lintV2.rows.filter((x) => x.group === 'retention') : null;
  const rowsBlock = (rows) => (rows ? { ok: rows.every((x) => x.ok), rows: Object.fromEntries(rows.map((x) => [x.code, { ok: x.ok, value: x.value }])) } : null);
  const b0 = beats[0] || {};
  return {
    v: META_VERSION,
    reel_id: reelId, date, dur: specDuration(S), fps: specFps(S),
    hook_variant: null,
    first_move: b0.scene ?? null,
    first3s_moves: beats.filter((b) => b.a < 3 && b.b > 0).map((b) => b.scene),
    hero: beats.filter((b) => b.hero === true || typeof b.hero === 'string').map((b) => ({ move: b.scene, t: b.a })),
    shots: beats.length, moves: uses, distinct_moves: Object.keys(uses).length,
    chapters: (raw.chapters || []).map((c) => ({ t: c.a, theme: themeAt(beats, c.a), kicker: c.label ?? null })),
    poses: { distinct: Object.keys(poseUses).length, swaps: sched.length, uses: poseUses },
    captions: { screens: heads.length, mean_words: heads.length ? r(words.length / heads.length, 2) : null, max_words: heads.length ? Math.max(...heads.map((h) => h.length)) : null,
      median_interval: r(median(beats.map((b) => b.b - b.a)), 3), accent_share: words.length ? r(words.filter((w) => w.key).length / words.length, 3) : null },
    stage_gap: qc?.pace?.status === 'ok' ? qc.pace.json.max_stage_gap_s : null,
    accent: null, keyword: null, words_method: 'timeline', mouth_open: r(mouthOpen, 3),
    hook: rowsBlock(hookRows), retention: rowsBlock(retRows), save_card: null, loop: qc?.loop ?? null,
    gates: qc ? { pass: !!qc.pass, size: qc.info ? `${qc.info.w}x${qc.info.h}` : null, rows: Object.fromEntries((qc.rows || []).map((x) => [x.name, { ok: !!x.ok, value: x.value }])) } : null,
    loudness: qc?.loudness ? { I: qc.loudness.lufs, TP: qc.loudness.tp, LRA: null, ok: qc.loudness.lufs != null && Math.abs(qc.loudness.lufs + 14) <= 1 && qc.loudness.tp != null && qc.loudness.tp <= -1.5 } : null,
    engine: 'r3', hero3d_first: b0.hero === true || typeof b0.hero === 'string', bar: BAR_V2_VERSION,
  };
}
