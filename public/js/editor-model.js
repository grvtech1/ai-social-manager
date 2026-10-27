// Pure view-model helpers. Estimates never masquerade as measured render timing.
export const seconds = (value) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
export function timelineOf(pkg, timings = null, { measured = false } = {}) {
  let clock = 0;
  return (pkg?.scenes ?? []).map((scene) => {
    const found = measured && timings?.scenes?.find((t) => t.id === scene.id || t.sceneId === scene.id);
    const duration = found && found.end > found.start ? found.end - found.start : Math.max(1, scene.narration.trim().split(/\s+/).length / 2.5);
    const segment = { id: scene.id, role: scene.role, text: scene.narration, start: clock, end: clock + duration, measured: Boolean(found), layout: scene.shot === 'cutaway' ? 'cutaway' : scene.layout ?? 'face' };
    clock = segment.end;
    return segment;
  });
}
export function frameTime(time, direction, fps = 30, duration = Infinity) {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('Frame rate must be positive');
  return Math.max(0, Math.min(duration, (Math.round(seconds(time) * fps) + Math.sign(direction)) / fps));
}
export function fpsOf(rate, fallback=30) {
  const [n,d=1]=String(rate ?? '').split('/').map(Number);
  return Number.isFinite(n)&&Number.isFinite(d)&&n>0&&d>0 ? n/d : fallback;
}
export function validRange(from, to, duration) {
  return Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from && to <= duration;
}
export function audioDb(value) {
  const db = Number(value);
  if (!Number.isFinite(db) || db < -60 || db > 0) throw new Error('Volume must be between -60 and 0 dB');
  return db;
}
