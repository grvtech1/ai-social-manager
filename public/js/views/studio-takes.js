// Studio → AI Edit → Takes (the AI Edit plan's stage 4): upload the takes from the phone's camera
// app, transcribe them (Kaggle: only the sound goes up), let the app choose the best part of a take
// for each point (from the transcripts only), check each choice by playing exactly that part, switch
// a point to another attempt, keep or leave out what you added, then join them into the video's
// camera clip. Planned line by line (the lines engine), the plan is the story screen (studio-story.js).
import { api, apiUpload, act, html, remount, toast, badge, fmtDate } from '../lib.js';
import { storyView, wireStory } from './studio-story.js';

const secs = (t) => `${Number(t).toFixed(1)} s`;
// A still from the middle of an attempt (made by the app the first time it is shown).
const still = (takeId, a) => html`<img class="take-thumb" src="/api/takes/${encodeURIComponent(takeId)}/frame?t=${((a.start + a.end) / 2).toFixed(2)}" alt="" loading="lazy" width="54" height="96">`;
const range = (a) => `${secs(a.start)}–${secs(a.end)}`;
const JOB_LABEL = { from_recording: 'Making your Studio recording a take (it then goes through AI Edit by itself)', transcribe: 'Transcribing', plan: 'Choosing the takes', join: 'Joining the takes', face: 'Measuring your eyes and face in the takes (choose again afterwards to use it)' };
// A point worth recording again: it misses words of the line, is not finished, or stumbles.
const weakness = (said) => (said ? [
  said.missing.length ? `misses "${said.missing.join(' ')}"` : said.coverage < 0.9 ? `says ${Math.round(said.coverage * 100)}% of the line` : null,
  said.ended ? null : 'not finished',
  said.fillers ? `${said.fillers} filler${said.fillers > 1 ? 's' : ''}` : null,
  said.repeats ? `${said.repeats} repeat${said.repeats > 1 ? 's' : ''}` : null,
  Number.isFinite(said.onLens) && said.onLens < 0.6 ? `eyes on the lens ${Math.round(said.onLens * 100)}%` : null,
  Number.isFinite(said.shut) && said.shut > 0.25 ? 'eyes half closed' : null,
].filter(Boolean) : []);

// A transcription AI Edit queued by itself (takes added on this laptop): when it starts, and a way to stop it first, so a
// part never to use (a call, a mistake) can be marked before the sound goes to Kaggle.
function autoStartLine(j) {
  const at = new Date(j.startsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return html`<div class="alert info small"><span>AI Edit transcribes the new takes by itself at ${at}, then chooses and joins them. A part never to use (a call, a mistake)? Mark it on the take first, or stop it for now.</span> <button class="btn sm" type="button" data-chain-stop="${j.id}">Not now</button></div>`;
}

function jobLine(jobs) {
  const running = Object.entries(jobs).filter(([, j]) => j && ['queued', 'running'].includes(j.status) && !j.startsAt);
  const failed = Object.entries(jobs).filter(([, j]) => j?.status === 'failed');
  return html`${jobs.transcribe?.startsAt ? autoStartLine(jobs.transcribe) : ''}${running.map(([k]) => html`<div class="alert info small"><span class="row"><span class="spin" aria-hidden="true"></span><span>${JOB_LABEL[k]}… (it carries on in the background)</span></span></div>`)}
    ${failed.map(([k, j]) => html`<div class="alert danger small"><span>${JOB_LABEL[k]} failed: ${j.error}</span></div>`)}
    ${jobs.transcribe?.result?.notKept?.length ? html`<div class="alert warn small"><span>Not transcribed: ${jobs.transcribe.result.notKept.join(' · ')}</span></div>` : ''}
    ${jobs.transcribe?.result?.cleanup && !jobs.transcribe.result.cleanup.allVerified ? html`<div class="alert warn small"><span>The Kaggle copy of the sound is not confirmed deleted yet (the app checks again in a few hours): ${jobs.transcribe.result.cleanup.pending.join(' · ')}</span></div>` : ''}`;
}

function takeRow(t) {
  return html`<li>
    <div class="take-top"><a class="take-name" href="${t.url}" target="_blank" rel="noopener">${t.name}</a><span class="muted small">${t.seconds ? `${secs(t.seconds)} · ` : ''}added ${fmtDate(t.createdAt)}</span>
      ${t.transcript ? badge('pass', `${t.transcript.words} words`) : badge('warn', 'not transcribed')}${t.clipped ? badge('warn', 'sound clipped') : ''}</div>
    ${t.transcript ? html`<div class="help take-transcript" title="${t.transcript.text}">${t.transcript.source}: "${t.transcript.text}${t.transcript.text.length >= 400 ? '…' : ''}"</div>` : ''}
    ${t.unheard?.seconds >= 1.5 ? html`<div class="alert warn small"><span>${t.unheard.seconds} s of your speech has no words in this transcript (${t.unheard.stretches.map((s) => `${secs(s.from)}–${secs(s.to)}`).join(', ')}): the lines you said there would be cut out. <button class="btn sm" type="button" data-again="${t.id}">Transcribe it again</button></span></div>` : ''}
    <details class="take-exclude" data-open="ex-${t.id}"><summary>${t.exclude.length ? html`Left out: <span data-left-out>${t.exclude.map((r) => `${secs(r.from)}–${secs(r.to)}`).join(', ')}</span> · change` : 'Leave out a part of it…'}</summary>
      <div class="row small"><label class="small">leave out from <input type="number" min="0" step="0.1" data-ex-from="${t.id}" data-typed="ex-from-${t.id}" class="sm-num"> to <input type="number" min="0" step="0.1" data-ex-to="${t.id}" data-typed="ex-to-${t.id}" class="sm-num"> s</label>
        <button class="btn sm" data-ex-add="${t.id}" type="button">Leave out</button>${t.exclude.length ? html`<button class="btn sm ghost" data-ex-clear="${t.id}" type="button">Use all of it</button>` : ''}</div>
    </details></li>`;
}

function pointRow(p, line, takes) {
  const name = (id) => takes.find((t) => t.id === id)?.name ?? 'a take';
  const url = (id) => takes.find((t) => t.id === id)?.url;
  if (!p.takeId) return html`<div class="sb-point"><div class="row small"><strong class="sb-n">${line.n}</strong> <span class="badge">${line.role}</span> ${badge('fail', 'no take has it')}</div><p class="sb-line">${line.narration}</p><p class="help">Record this point again, add the take and choose again.</p></div>`;
  const runs = [...p.added.map((r) => ({ ...r, dropped: false })), ...p.drop.map((r) => ({ ...r, dropped: true }))].sort((a, b) => a.start - b.start);
  return html`<div class="sb-point">
    <div class="take-point">${still(p.takeId, p)}<div>
      <div class="row small"><strong class="sb-n">${line.n}</strong> <span class="badge">${line.role}</span> <span class="badge info">${name(p.takeId)} · ${range(p)}</span> <span class="muted">score ${p.score}</span></div>
      <p class="sb-line">${line.narration}</p>
      <p class="help">${p.why}</p>
      ${p.said ? html`<div class="row small">${!p.said.missing.length && p.said.coverage >= 0.9 && p.said.ended ? badge('pass', 'says the whole line') : ''}${weakness(p.said).map((w) => badge('warn', w))}</div>` : ''}
      <video class="take-play" controls playsinline preload="none" src="${url(p.takeId)}#t=${p.start.toFixed(2)},${p.end.toFixed(2)}"></video>
      ${runs.length ? html`<div class="take-words"><strong>Words you added:</strong>${runs.map((r) => html`<label class="check small"><input type="checkbox" data-keep="${p.sceneId}" data-start="${r.start}" data-end="${r.end}" ${r.dropped ? '' : 'checked'}><span>keep "${r.text}"</span></label>`)}</div>` : ''}
    </div></div>
    ${p.alternatives.length ? html`<p class="small muted">Other attempts</p><div class="take-alts">${p.alternatives.map((a) => html`<span class="take-alt">${still(a.takeId, a)}<span><a href="${url(a.takeId)}#t=${a.start.toFixed(2)},${a.end.toFixed(2)}" target="_blank" rel="noopener">${name(a.takeId)}</a><br><span class="muted">${range(a)} · score ${a.score}</span><br><button class="btn sm" type="button" data-use="${p.sceneId}" data-take="${a.takeId}" data-start="${a.start}" data-end="${a.end}">Use this</button></span></span>`)}</div>` : ''}
  </div>`;
}

/** The points worth recording again while the set-up is still there: missing words, not finished, stumbles. */
function recordAgain(t) {
  const weak = t.plan.points.map((p) => ({ p, line: t.lines.find((l) => l.sceneId === p.sceneId), why: p.takeId ? weakness(p.said) : ['no take has it'] }))
    .filter((x) => x.why.length && (!x.p.takeId || x.p.said.missing.length || x.p.said.coverage < 0.9 || !x.p.said.ended || x.p.said.fillers + x.p.said.repeats > 1 || x.p.said.onLens < 0.6));
  if (!weak.length) return html`<div class="alert good small"><span>Every point has a take that says its whole line, finished and clean.</span></div>`;
  return html`<div class="alert warn small"><span><strong>Record again</strong> (while the camera and light are still set up): ${weak.map((x) => `point ${x.line?.n ?? '?'} — ${x.why.join(', ')}`).join(' · ')}</span></div>`;
}

/**
 * The Takes section into `el` for content detail `d`: from `data` (already fetched) or fetched here;
 * `onData` hears each new state (the AI Edit steps row follows it).
 */
export async function mountTakes(el, d, refresh, data = null, onData = null) {
  const id = d.item.id;
  const t = data ?? await api('GET', `/api/content/${id}/takes`);
  // Measuring his face runs on its own and never holds up choosing or joining.
  const busy = Object.entries(t.jobs).some(([k, j]) => k !== 'face' && j && ['queued', 'running'].includes(j.status));
  const untranscribed = t.takes.filter((x) => !x.transcript).length;
  const transcribed = t.takes.some((x) => x.transcript);
  // One filled button: the step that comes next.
  const next = !t.takes.length ? 'upload' : untranscribed ? 'transcribe' : !t.plan ? 'plan' : 'join';
  const tone = (step) => (step === next ? 'btn primary' : 'btn');
  const story = t.plan?.engine === 'lines' ? storyView(t) : null;
  const joinBlocked = story && !story.ready;
  remount(el, html`
    <p class="ae-lead">Record with the phone's own camera app — each shot on its own, two takes each — then add the files here.</p>
    <details class="ae-help" data-open="help-takes"><summary>How the app uses them</summary><p>It finds every attempt at every point in them, chooses the best ones for the whole video from what you said (never from your face), and joins them — cuts fall between words, never inside one.</p></details>
    <div class="takes-add"><input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" multiple data-files aria-label="Take files">
      <label class="check small"><input type="checkbox" data-consent><span>These are takes of me</span></label>
      <button class="${tone('upload')}" data-upload type="button">Add takes</button><span class="muted small" data-progress></span></div>
    ${t.takes.length ? html`<ol class="take-list">${t.takes.map(takeRow)}</ol>` : html`<p class="small muted">No takes yet.</p>`}
    ${t.total > t.maxTakes ? html`<div class="alert warn small"><span>This video has ${t.total} takes; the app reads the newest ${t.maxTakes}. Older ones are left out.</span></div>` : ''}
    ${jobLine(t.jobs)}
    <div class="take-actions">
      <div class="take-action-wrap">
        <button class="${tone('transcribe')}" data-run="transcribe" type="button" ${!untranscribed || busy ? 'disabled' : ''}>Transcribe ${untranscribed ? `(${untranscribed})` : ''}${t.kaggle ? ' on Kaggle' : ' on this PC'}</button>
        <span class="take-hint">${t.offlineSpeech ? 'Offline faster-whisper: CPU int8; no upload or download. Needs installed local files; check Hindi/English words by ear.' : t.kaggle ? 'Kaggle: Whisper large-v3, only the sound goes up, deleted after' : 'This PC — weaker on Hinglish; turn on Kaggle in Setup → Advanced for best results'}</span>
      </div>
      <div class="take-action-wrap">
        <button class="${tone('plan')}" data-run="plan" type="button" ${!transcribed || busy ? 'disabled' : ''}>${t.plan ? 'Choose again' : 'Choose the best takes'}</button>
        <span class="take-hint">Picks the best part of each take for every line (no AI, transcripts only)</span>
      </div>
      ${t.plan ? html`<div class="take-action-wrap"><button class="${tone('join')}" data-run="join" type="button" ${busy || joinBlocked ? 'disabled' : ''}>Join and use as the camera clip</button><span class="take-hint">${joinBlocked ? 'Decide about the lines below first' : 'Cuts between words, never inside one — this becomes the video\'s camera clip'}</span></div>` : ''}
    </div>
    ${t.joined ? html`<p class="small">${badge('pass', 'joined')} ${t.joined.parts} parts, ${fmtDate(t.joined.madeAt)} — this is the video's camera clip now.</p>${t.joined.matched?.length ? html`<p class="help">Evened out to match the take used most: ${t.joined.matched.join(' · ')}.</p>` : ''}` : ''}
    ${t.plan && !story ? recordAgain(t) : ''}
    ${story ? html`<p class="small muted">Chosen ${fmtDate(t.plan.madeAt)}, line by line from what you said (no AI). Play each part to check it.</p>${story.view}` : ''}
    ${t.plan && !story ? html`<p class="small muted">Chosen ${fmtDate(t.plan.madeAt)} by ${t.plan.by === 'machine' ? 'the machine scores' : t.plan.by.replace(/^ai:/, '')}. Play each part to check it; change what you like, then join.</p>
      <div class="sb-list">${t.plan.points.map((p) => pointRow(p, t.lines.find((l) => l.sceneId === p.sceneId) ?? { n: '?', role: '', narration: '' }, t.takes))}</div>` : ''}`);
  onData?.(t);

  const $ = (sel) => el.querySelector(sel);
  const again = () => mountTakes(el, d, refresh, null, onData);
  if (story) wireStory(el, id, again);
  $('[data-upload]').onclick = (e) => act(e.currentTarget, async () => {
    const files = [...$('[data-files]').files];
    if (!files.length) throw new Error('Choose the take files first');
    if (!$('[data-consent]').checked) throw new Error('Tick that these are takes of you');
    for (const [k, file] of files.entries()) {
      const q = new URLSearchParams({ kind: 'take_video', usage_rights: 'owned', voice_consent: '1', filename: file.name, content_id: id });
      await apiUpload(`/api/assets?${q}`, file, { headers: { 'Content-Type': file.type || 'application/octet-stream' }, onProgress: (f) => { $('[data-progress]').textContent = `${k + 1}/${files.length}: ${Math.round(f * 100)}%`; } });
    }
    await again();
  }, 'Takes added');
  el.querySelectorAll('[data-chain-stop]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('POST', `/api/jobs/${b.dataset.chainStop}/cancel`);
      await refresh();
    }, 'Stopped: press Transcribe when the takes are ready');
  });
  /** A press refused because the takes changed since this page was drawn: drawn again as they are now; he presses again himself. */
  const sent = (press) => press.catch(async (err) => { if (err.status === 409) await refresh(); throw err; });
  el.querySelectorAll('[data-run]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await sent(api('POST', `/api/content/${id}/takes/${b.dataset.run}`, { asks: t.asks, ...(b.dataset.run === 'transcribe' ? { takeIds: t.toHear } : {}) }));
      await refresh();
    }, { transcribe: 'Transcribing the takes', plan: 'Choosing the best takes', join: 'Joining the takes' }[b.dataset.run]);
  });
  el.querySelectorAll('[data-again]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await sent(api('POST', `/api/content/${id}/takes/transcribe`, { again: [b.dataset.again], asks: t.asks }));
      await refresh();
    }, 'Transcribing it again');
  });
  el.querySelectorAll('[data-use]').forEach((b) => {
    b.onclick = () => act(b, async () => {
      await api('PUT', `/api/content/${id}/takes/plan/${b.dataset.use}`, { use: { takeId: b.dataset.take, start: Number(b.dataset.start), end: Number(b.dataset.end) } });
      await again();
    }, 'Switched');
  });
  // Fields found by comparing their data, never by a selector built from an id.
  const fieldsOf = (attr, key, value) => [...el.querySelectorAll(`[${attr}]`)].filter((x) => x.dataset[key] === value);
  el.querySelectorAll('[data-keep]').forEach((c) => {
    c.onchange = () => act(c, async () => {
      const sceneId = c.dataset.keep;
      const drop = fieldsOf('data-keep', 'keep', sceneId).filter((x) => !x.checked).map((x) => ({ start: Number(x.dataset.start), end: Number(x.dataset.end) }));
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
      const [fromBox] = fieldsOf('data-ex-from', 'exFrom', take.id);
      const [toBox] = fieldsOf('data-ex-to', 'exTo', take.id);
      const range = { from: Number(fromBox.value), to: Number(toBox.value) };
      return exclude(take.id, [...take.exclude, range]).then(() => {
        // Saved: the boxes start empty for the next part (a refused part keeps what was typed).
        [...fieldsOf('data-ex-from', 'exFrom', take.id), ...fieldsOf('data-ex-to', 'exTo', take.id)].forEach((x) => { x.value = ''; });
      });
    });
  });
  el.querySelectorAll('[data-ex-clear]').forEach((b) => { b.onclick = () => act(b, () => exclude(b.dataset.exClear, [])); });
}
