// Studio → AI Edit → Takes, the story screen of the lines engine (src/content/story-plan.js): every line of the
// script as the app chose it from his takes — kept (which take, when; play exactly that part), or in no take (why;
// he leaves it out, or the join waits until he records it) — what was cut out of his takes and why, the tellings
// left out, and this video's pace. A point with nothing recorded can be taken out of the script from here.
import { api, act, html, badge } from '../lib.js';

const secs = (t) => `${Number(t).toFixed(1)} s`;
const PACES = [1, 1.02, 1.03, 1.05];

function lineRow(l, takes, sceneEmpty) {
  const take = takes.find((t) => t.id === l.takeId);
  if (l.status === 'kept') {
    return html`<li class="story-line">${badge('pass', 'kept')} <span class="story-text">${l.text}</span>
      <span class="muted small">${take?.name ?? 'a take'} · ${secs(l.start)}–${secs(l.end)}${l.coverage < 1 ? ` · ${Math.round(l.coverage * 100)}% of the words heard` : ''} · ${l.why}</span>
      ${take ? html`<video class="take-play" controls playsinline preload="none" src="${take.url}#t=${l.start.toFixed(2)},${l.end.toFixed(2)}"></video>` : ''}</li>`;
  }
  const decided = l.decision === 'leave';
  return html`<li class="story-line">${decided ? badge('warn', 'left out (your OK)') : badge('fail', 'in no take')} <span class="story-text">${l.text}</span>
    <span class="muted small">${l.why}</span>
    ${sceneEmpty ? '' : decided
      ? html`<button class="btn sm ghost" type="button" data-line="${l.id}" data-decide="">Wait for a take of it</button>`
      : html`<button class="btn sm" type="button" data-line="${l.id}" data-decide="leave">Leave it out</button>`}</li>`;
}

function pointBlock(scene, n, plan, takes) {
  const lines = plan.lines.filter((l) => l.sceneId === scene.sceneId);
  const empty = !lines.some((l) => l.status === 'kept');
  const lineIds = new Set(lines.map((l) => l.id));
  const cuts = plan.pieces.filter((p) => p.lineIds.some((id) => lineIds.has(id))).flatMap((p) => p.cutouts);
  const leftOut = (plan.leftOut ?? []).filter((x) => lineIds.has(x.lineId));
  const name = (id) => takes.find((t) => t.id === id)?.name ?? 'a take';
  return html`<div class="sb-point">
    <div class="row small"><strong class="sb-n">${n}</strong> <span class="badge">${scene.role}</span>${empty ? badge('fail', 'nothing recorded') : ''}</div>
    <ul class="story-lines">${lines.map((l) => lineRow(l, takes, empty))}</ul>
    ${empty ? html`<p class="help">Point ${n} has nothing in any take: record it and choose again, or take the point out of the script.</p>
      <button class="btn sm" type="button" data-remove-point="${scene.sceneId}">Take point ${n} out of the script</button>` : ''}
    ${cuts.length ? html`<p class="small"><strong>Cut out:</strong> ${cuts.map((c) => `"${c.text}" (${c.why})`).join(' · ')}</p>` : ''}
    ${leftOut.length ? html`<details class="small"><summary>Other tellings left out (${leftOut.length})</summary><ul>${leftOut.map((x) => html`<li>${x.why}: ${name(x.takeId)} at ${secs(x.start)}</li>`)}</ul></details>` : ''}
  </div>`;
}

/** What the last line-by-line join did, in words. */
function joinedReport(j) {
  if (!j || j.engine !== 'lines') return '';
  const pauses = j.pieces.reduce((t, p) => t + p.pauses, 0);
  const hes = j.pieces.reduce((t, p) => t + p.hesitations, 0);
  const cuts = j.pieces.flatMap((p) => p.cuts.map((c) => c.text));
  return html`<p class="help">Last join: ${j.pieces.length} piece(s), ${j.parts} parts${j.speed !== 1 ? ` at ${j.speed}x` : ''}; ${pauses} long pause(s) shortened, ${hes} hesitation(s) cut${cuts.length ? `, cut out ${cuts.map((c) => `"${c}"`).join(', ')}` : ''}.</p>`;
}

/** The story screen into `el` (the Takes view's plan area). Returns whether the join may run. */
export function storyView(t) {
  const plan = t.plan;
  const waiting = plan.lines.filter((l) => l.status === 'missing' && !l.decision);
  const kept = plan.lines.filter((l) => l.status === 'kept').length;
  const ready = !waiting.length && t.lines.every((s) => plan.lines.some((l) => l.sceneId === s.sceneId && l.status === 'kept'));
  return {
    ready,
    view: html`<div class="story">
      <p class="small"><strong>Story:</strong> ${kept} of ${plan.lines.length} lines found in your takes, ${plan.pieces.length} piece(s) to cut.
        <label class="small">Pace <select data-pace>${PACES.map((p) => html`<option value="${p}" ${Math.abs(p - t.speed) < 1e-6 ? 'selected' : ''}>${p === 1 ? '1x (as recorded)' : `${p}x`}</option>`)}</select></label></p>
      ${waiting.length ? html`<div class="alert warn small"><span>${waiting.length === 1 ? 'A line is' : `${waiting.length} lines are`} in no take. A line is never dropped without your OK: leave ${waiting.length > 1 ? 'them' : 'it'} out below, or record ${waiting.length > 1 ? 'them' : 'it'} and choose again. The join waits until then.</span></div>` : ''}
      ${joinedReport(t.joined)}
      <div class="sb-list">${t.lines.map((s) => pointBlock(s, s.n, plan, t.takes))}</div>
    </div>`,
  };
}

/** The story screen's buttons: decisions, the pace, taking an empty point out. `again()` remounts the view. */
export function wireStory(el, id, again) {
  el.querySelectorAll('[data-decide]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('PUT', `/api/content/${id}/takes/lines/${encodeURIComponent(b.dataset.line)}`, { decision: b.dataset.decide || null });
      await again();
    }, b.dataset.decide ? 'Left out' : 'Waits for a take');
  });
  const pace = el.querySelector('[data-pace]');
  if (pace) pace.onchange = () => act(pace, async () => { await api('PUT', `/api/content/${id}/takes/speed`, { speed: Number(pace.value) }); }, 'Pace saved: join again to use it');
  el.querySelectorAll('[data-remove-point]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('DELETE', `/api/content/${id}/points/${encodeURIComponent(b.dataset.removePoint)}`);
      await again();
    }, 'Point taken out');
  });
}
