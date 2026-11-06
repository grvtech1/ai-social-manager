// presenter.js - bottom-right presenter (white sticker outline). Pose schedule from the spec, mouth schedule from Rhubarb (3 states + oo),
// blinks from the spec. Every pose is drawn at its own locked-head-scale plan; render(t) is a pure function of t.
import { presenterPlan, POSE_BBOX } from './presenter-plan.js';

export async function mountPresenter({ poses, mouth, blinks, fps }) {
  const host = document.getElementById('presenter');
  const rig = await (await fetch('/assets/muse/muse-rig.json')).json();
  const extra = await fetch('/assets/pose-bbox.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const table = { ...extra, ...POSE_BBOX };
  const plans = {};
  Object.keys(rig.poses).filter((n) => table[n]).forEach((n) => { plans[n] = presenterPlan(n, table); });
  const sched = [...poses].sort((a, b) => a[0] - b[0]);
  window.MuseRig.mount(host, { fps, poses: sched, mouth, blinks, rig, base: '/assets/muse/' });
  await Promise.all([...host.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  const poseAt = (t) => { let k = 0; while (k + 1 < sched.length && sched[k + 1][0] <= t) k++; return sched[k][1]; };
  let shown = null;
  const place = (name) => {
    if (name === shown) return;
    const p = plans[name] || plans.rest;
    host.style.left = `${p.left}px`;
    host.style.transform = `scale(${p.s})`;
    shown = name;
  };
  return {
    plan: (name) => plans[name] || plans.rest,
    planAt: (t) => plans[poseAt(t)] || plans.rest,
    poseAt,
    render(t) { place(poseAt(t)); window.MuseRig.render(t); },
  };
}
