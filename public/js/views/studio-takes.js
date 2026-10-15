// Studio → AI Edit → Takes (the AI Edit plan's stage 4): upload the takes from the phone's camera
// app, transcribe them (Kaggle: only the sound goes up), let the app choose the best part of a take
// for each point (from the transcripts only), check each choice by playing exactly that part, switch
// a point to another attempt, keep or leave out what you added, then join them into the video's
// camera clip.
import { api, apiUpload, act, html, mount, toast, badge, fmtDate } from '../lib.js';

const secs = (t) => `${Number(t).toFixed(1)} s`;
// A still from the middle of an attempt (made by the app the first time it is shown).
const still = (takeId, a) => html`<img class="take-thumb" src="/api/takes/${encodeURIComponent(takeId)}/frame?t=${((a.start + a.end) / 2).toFixed(2)}" alt="" loading="lazy" width="54" height="96">`;
const range = (a) => `${secs(a.start)}–${secs(a.end)}`;
const JOB_LABEL = { transcribe: 'Transcribing', plan: 'Choosing the takes', join: 'Joining the takes', face: 'Measuring your eyes and face in the takes (choose again afterwards to use it)' };
// A point worth recording again: it misses words of the line, is not finished, or stumbles.
const weakness = (said) => (said ? [
  said.missing.length ? `misses "${said.missing.join(' ')}"` : said.coverage < 0.9 ? `says ${Math.round(said.coverage * 100)}% of the line` : null,
  said.ended ? null : 'not finished',
  said.fillers ? `${said.fillers} filler${said.fillers > 1 ? 's' : ''}` : null,
  said.repeats ? `${said.repeats} repeat${said.repeats > 1 ? 's' : ''}` : null,
  Number.isFinite(said.onLens) && said.onLens < 0.6 ? `eyes on the lens ${Math.round(said.onLens * 100)}%` : null,
  Number.isFinite(said.shut) && said.shut > 0.25 ? 'eyes half closed' : null,
].filter(Boolean) : []);

function jobLine(jobs) {
  const running = Object.entries(jobs).filter(([, j]) => j && ['queued', 'running'].includes(j.status));
  const failed = Object.entries(jobs).filter(([, j]) => j?.status === 'failed');
  return html`${running.map(([k]) => html`<div class="alert info small"><span>${JOB_LABEL[k]}… (it carries on in the background)</span></div>`)}
    ${failed.map(([k, j]) => html`<div class="alert danger small"><span>${JOB_LABEL[k]} failed: ${j.error}</span></div>`)}
    ${jobs.transcribe?.result?.notKept?.length ? html`<div class="alert warn small"><span>Not transcribed: ${jobs.transcribe.result.notKept.join(' · ')}</span></div>` : ''}
    ${jobs.transcribe?.result?.cleanup && !jobs.transcribe.result.cleanup.allVerified ? html`<div class="alert warn small"><span>The Kaggle copy of the sound is not confirmed deleted yet (the app checks again in a few hours): ${jobs.transcribe.result.cleanup.pending.join(' · ')}</span></div>` : ''}`;
}

function takeRow(t) {
  return html`<li><a href="${t.url}" target="_blank" rel="noopener">${t.name}</a> <span class="muted small">${t.seconds ? secs(t.seconds) : ''} · added ${fmtDate(t.createdAt)}</span>
    ${t.transcript ? badge('pass', `${t.transcript.words} words`) : badge('warn', 'not transcribed')} ${t.clipped ? badge('warn', 'sound clipped') : ''}
    ${t.transcript ? html`<div class="help">${t.transcript.source}: "${t.transcript.text}${t.transcript.text.length >= 400 ? '…' : ''}"</div>` : ''}
    <div class="row small">${t.exclude.length ? html`<span>Left out: ${t.exclude.map((r) => `${secs(r.from)}–${secs(r.to)}`).join(', ')}</span>` : ''}
      <label class="small">leave out from <input type="number" min="0" step="0.1" data-ex-from="${t.id}" class="sm-num"> to <input type="number" min="0" step="0.1" data-ex-to="${t.id}" class="sm-num"> s</label>
      <button class="btn sm ghost" data-ex-add="${t.id}" type="button">Leave out</button>${t.exclude.length ? html`<button class="btn sm ghost" data-ex-clear="${t.id}" type="button">Use all of it</button>` : ''}</div></li>`;
}

function pointRow(p, line, takes) {
  const name = (id) => takes.find((t) => t.id === id)?.name ?? 'a take';
  const url = (id) => takes.find((t) => t.id === id)?.url;
  if (!p.takeId) return html`<div class="sb-point"><div class="row small"><strong>${line.n}</strong> <span class="badge">${line.role}</span> ${badge('fail', 'no take has it')}</div><p class="small">${line.narration}</p><p class="help">Record this point again, add the take and choose again.</p></div>`;
  const runs = [...p.added.map((r) => ({ ...r, dropped: false })), ...p.drop.map((r) => ({ ...r, dropped: true }))].sort((a, b) => a.start - b.start);
  return html`<div class="sb-point">
    <div class="row small">${still(p.takeId, p)}<strong>${line.n}</strong> <span class="badge">${line.role}</span> <span class="badge info">${name(p.takeId)} · ${range(p)}</span> <span class="muted">score ${p.score}</span></div>
    <p class="small">${line.narration}</p>
    <p class="help">${p.why}</p>
    ${p.said ? html`<div class="row small">${!p.said.missing.length && p.said.coverage >= 0.9 && p.said.ended ? badge('pass', 'says the whole line') : ''}${weakness(p.said).map((w) => badge('warn', w))}</div>` : ''}
    <video class="take-play" controls preload="none" src="${url(p.takeId)}#t=${p.start.toFixed(2)},${p.end.toFixed(2)}"></video>
    ${runs.length ? html`<div class="small"><strong>Words you added:</strong>${runs.map((r) => html`<label class="check small"><input type="checkbox" data-keep="${p.sceneId}" data-start="${r.start}" data-end="${r.end}" ${r.dropped ? '' : 'checked'}><span>keep "${r.text}"</span></label>`)}</div>` : ''}
    ${p.alternatives.length ? html`<div class="row small">Other attempts: ${p.alternatives.map((a) => html`<span class="take-alt">${still(a.takeId, a)}<a href="${url(a.takeId)}#t=${a.start.toFixed(2)},${a.end.toFixed(2)}" target="_blank" rel="noopener">${name(a.takeId)} · ${range(a)}</a> <span class="muted">${a.score}</span> <button class="btn sm ghost" type="button" data-use="${p.sceneId}" data-take="${a.takeId}" data-start="${a.start}" data-end="${a.end}">Use this</button></span>`)}</div>` : ''}
  </div>`;
}

/** The points worth recording again while the set-up is still there: missing words, not finished, stumbles. */
function recordAgain(t) {
  const weak = t.plan.points.map((p) => ({ p, line: t.lines.find((l) => l.sceneId === p.sceneId), why: p.takeId ? weakness(p.said) : ['no take has it'] }))
    .filter((x) => x.why.length && (!x.p.takeId || x.p.said.missing.length || x.p.said.coverage < 0.9 || !x.p.said.ended || x.p.said.fillers + x.p.said.repeats > 1 || x.p.said.onLens < 0.6));
  if (!weak.length) return html`<div class="alert good small"><span>Every point has a take that says its whole line, finished and clean.</span></div>`;
  return html`<div class="alert warn small"><span><strong>Record again</strong> (while the camera and light are still set up): ${weak.map((x) => `point ${x.line?.n ?? '?'} — ${x.why.join(', ')}`).join(' · ')}</span></div>`;
}

/** The Takes section into `el` for content detail `d`. */
export async function mountTakes(el, d, refresh) {
  const id = d.item.id;
  const t = await api('GET', `/api/content/${id}/takes`);
  // Measuring his face runs on its own and never holds up choosing or joining.
  const busy = Object.entries(t.jobs).some(([k, j]) => k !== 'face' && j && ['queued', 'running'].includes(j.status));
  const untranscribed = t.takes.filter((x) => !x.transcript).length;
  mount(el, html`
    <p class="small muted">Record with the phone's own camera app (each shot on its own, two takes each), then add the files here. The app finds every attempt at every point in them, chooses the best ones for the whole video from what you said (never from your face), and joins them — cuts fall between words, never inside one.</p>
    <div class="row small"><input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" multiple data-files>
      <label class="check small"><input type="checkbox" data-consent><span>These are takes of me</span></label>
      <button class="btn" data-upload type="button">Add takes</button><span class="muted" data-progress></span></div>
    ${t.takes.length ? html`<ol class="small">${t.takes.map(takeRow)}</ol>` : html`<p class="small muted">No takes yet.</p>`}
    ${t.total > t.maxTakes ? html`<div class="alert warn small"><span>This video has ${t.total} takes; the app reads the newest ${t.maxTakes}. Older ones are left out.</span></div>` : ''}
    ${jobLine(t.jobs)}
    <div class="row">
      <button class="btn" data-run="transcribe" type="button" ${!untranscribed || busy ? 'disabled' : ''} title="${t.kaggle ? 'Whisper large-v3 on a free Kaggle T4: only the sound goes up, deleted afterwards' : 'The cloud is off (Setup → Cloud): this PC transcribes (weaker on Hinglish)'}">Transcribe ${untranscribed ? `(${untranscribed})` : ''}${t.kaggle ? ' on Kaggle' : ' on this PC'}</button>
      <button class="btn" data-run="plan" type="button" ${!t.takes.some((x) => x.transcript) || busy ? 'disabled' : ''}>${t.plan ? 'Choose again' : 'Choose the best takes'}</button>
      ${t.plan ? html`<button class="btn primary" data-run="join" type="button" ${busy ? 'disabled' : ''}>Join and use as the camera clip</button>` : ''}
    </div>
    ${t.joined ? html`<p class="small">${badge('pass', 'joined')} ${t.joined.parts} parts, ${fmtDate(t.joined.madeAt)} — this is the video's camera clip now.</p>${t.joined.matched?.length ? html`<p class="help">Evened out to match the take used most: ${t.joined.matched.join(' · ')}.</p>` : ''}` : ''}
    ${t.plan ? recordAgain(t) : ''}
    ${t.plan ? html`<p class="small muted">Chosen ${fmtDate(t.plan.madeAt)} by ${t.plan.by === 'machine' ? 'the machine scores' : t.plan.by.replace(/^ai:/, '')}. Play each part to check it; change what you like, then join.</p>
      ${t.plan.points.map((p) => pointRow(p, t.lines.find((l) => l.sceneId === p.sceneId) ?? { n: '?', role: '', narration: '' }, t.takes))}` : ''}`);

  const $ = (sel) => el.querySelector(sel);
  const again = () => mountTakes(el, d, refresh);
  $('[data-upload]').onclick = (e) => act(e.target, async () => {
    const files = [...$('[data-files]').files];
    if (!files.length) throw new Error('Choose the take files first');
    if (!$('[data-consent]').checked) throw new Error('Tick that these are takes of you');
    for (const [k, file] of files.entries()) {
      const q = new URLSearchParams({ kind: 'take_video', usage_rights: 'owned', voice_consent: '1', filename: file.name, content_id: id });
      await apiUpload(`/api/assets?${q}`, file, { headers: { 'Content-Type': file.type || 'application/octet-stream' }, onProgress: (f) => { $('[data-progress]').textContent = `${k + 1}/${files.length}: ${Math.round(f * 100)}%`; } });
    }
    await again();
  }, 'Takes added');
  el.querySelectorAll('[data-run]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('POST', `/api/content/${id}/takes/${b.dataset.run}`);
      await refresh();
    }, { transcribe: 'Transcribing the takes', plan: 'Choosing the best takes', join: 'Joining the takes' }[b.dataset.run]);
  });
  el.querySelectorAll('[data-use]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('PUT', `/api/content/${id}/takes/plan/${b.dataset.use}`, { use: { takeId: b.dataset.take, start: Number(b.dataset.start), end: Number(b.dataset.end) } });
      await again();
    }, 'Switched');
  });
  el.querySelectorAll('[data-keep]').forEach((c) => {
    c.onchange = () => act(c, async () => {
      const sceneId = c.dataset.keep;
      const drop = [...el.querySelectorAll(`[data-keep="${sceneId}"]`)].filter((x) => !x.checked).map((x) => ({ start: Number(x.dataset.start), end: Number(x.dataset.end) }));
      await api('PUT', `/api/content/${id}/takes/plan/${sceneId}`, { drop });
    });
  });
  const exclude = async (takeId, ranges) => {
    await api('PUT', `/api/assets/${takeId}/exclude`, { ranges });
    toast('Saved: choose the takes again to use it');
    await again();
  };
  el.querySelectorAll('[data-ex-add]').forEach((b) => {
    b.onclick = () => act(b, () => {
      const take = t.takes.find((x) => x.id === b.dataset.exAdd);
      const from = Number(el.querySelector(`[data-ex-from="${take.id}"]`).value);
      const to = Number(el.querySelector(`[data-ex-to="${take.id}"]`).value);
      return exclude(take.id, [...take.exclude, { from, to }]);
    });
  });
  el.querySelectorAll('[data-ex-clear]').forEach((b) => { b.onclick = () => act(b, () => exclude(b.dataset.exClear, [])); });
}
