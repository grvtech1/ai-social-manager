// Slice 1A B2: what Review's player shows is bound to the render being watched. Pure (no DOM, no network).
//  - A step (chapter) names a package scene ONLY through an explicit mapping: the scene id stored with the render's rows (an app
//    render, a verified Stage import, a native 3D render whose segment -> scene table mapped every part), else, for a native 3D
//    render whose table mapped nothing, the table's own parts as "Part n". Legacy rows without ids keep their old position only when
//    the counts agree. A render of another version, or an id the package no longer has, is a part, never another scene.
//  - A finding (a warning with a time) carries the render identity (render id, MP4 sha256, receipt timeline sha256) and the mapped scene
//    at its time; a check made on another render is not offered (it points into another picture).
//  - Times are the video's own clock: the first frame is 0 (the exact preview keeps the same rule: B1).
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.videos;
const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const roleWord = (role) => T.detail.roles[role] ?? (String(role ?? '') ? String(role)[0].toUpperCase() + String(role).slice(1) : '');

/** -> [{ start, scene | null }] for the watched render */
function partsOf(d) {
  const t = d?.render?.timings ?? {};
  const scenes = d?.version?.package?.scenes ?? [];
  // an unmapped native reel whose parts are its beats: the old look (no steps), not a "Part n" per beat
  const beatFlood = !t.sceneMap?.by && t.engineTimeline?.segmentsFrom === 'beats';
  const rows = (t.scenes ?? []).length ? t.scenes : beatFlood ? [] : (t.sceneMap?.rows ?? []);
  const sameVersion = !d?.render?.version_id || !d?.version?.id || d.render.version_id === d.version.id;
  const byId = new Map(scenes.map((s) => [s.id, s]));
  // a table that matched by POSITION (ids unrelated, counts equal) only suggests the scene: "likely", never a certain scene
  const byPosition = t.sceneMap?.by === 'position';
  return rows.map((r, i) => {
    const start = Number.isFinite(r?.start) ? r.start : 0;
    if (!sameVersion) return { start, scene: null };
    if (byPosition) return { start, scene: null, likely: byId.get(r?.sceneId) ?? null };
    if (r && Object.hasOwn(r, 'sceneId')) return { start, scene: byId.get(r.sceneId) ?? null };
    return { start, scene: rows.length === scenes.length ? scenes[i] ?? null : null };
  });
}

/** One step per part at its start time, named by its mapped scene's role ("Explanation 1" when a role repeats), else "Part n". */
export function chaptersFrom(d) {
  const parts = partsOf(d);
  const words = parts.map((p, i) => {
    if (p.scene) return roleWord(p.scene.role) || fmt(T.detail.scene, { n: i + 1 });
    if (p.likely) return fmt(T.detail.likely, { n: i + 1, role: roleWord(p.likely.role) || fmt(T.detail.scene, { n: i + 1 }) });
    return fmt(T.detail.part, { n: i + 1 });
  });
  const seen = new Map();
  return parts.map((p, i) => {
    seen.set(words[i], (seen.get(words[i]) ?? 0) + 1);
    const label = p.scene && words.filter((w) => w === words[i]).length > 1 ? `${words[i]} ${seen.get(words[i])}` : words[i];
    return Object.freeze({ at: p.start, label, sceneId: p.scene?.id ?? null, ...(p.likely ? { likely: true } : {}) });
  });
}

/** warns: [{ id, label, chips: [{ t }] }] -> the player's warnings, each bound to the render and to the mapped scene at its time ([] for a stale check). */
export function boundFindings(d, chapters, warns, state) {
  if (!d.qc || d.qc.render_id !== d.render?.id) return [];
  const identity = { renderId: d.render?.id ?? null, videoSha256: d.render?.video_sha256 ?? null, timelineSha256: d.render?.timings?.timingReceipt?.timelineSha256 ?? null };
  const sceneAt = (t) => [...chapters].reverse().find((c) => c.at <= t) ?? null;
  return warns.flatMap((c) => c.chips.map((chip) => {
    const step = sceneAt(chip.t);
    return Object.freeze({ id: `${c.id}@${chip.t}`, at: chip.t, label: c.label, state, ...identity, sceneId: step?.sceneId ?? null, sceneLabel: step?.sceneId || step?.likely ? step.label : null });
  }));
}

/** The file the render came from, named only when some step has no scene (so he can find the part himself), else null. */
export function sourceName(d, chapters) {
  const from = d.render?.timings?.imported?.from;
  if ((chapters.length > 0 && chapters.every((c) => c.sceneId)) || typeof from !== 'string' || !from) return null;
  return from.split(/[\\/]/).pop();
}
