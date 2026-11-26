import { api, html, mount, toast, state } from '../lib.js';
import { createdByLabel } from '../strings.js';
import { frameTime, fpsOf, timelineOf } from '../editor-model.js';
import { openAssetUpload } from './studio-editor.js';
import { extraControls,wireExtraControls,mediaCard } from './studio-editroom-controls.js';
import { canvasControls,wireCanvasControls } from './studio-editroom-canvas.js';
import { mountMotionCanvas } from './studio-motion-canvas.js';
import {timelineTracks,wireTimelineTracks} from './studio-editroom-tracks.js';
// [slice2-word-trim] M2 Slice 2 — snap helper for word-boundary trim handles.
import { nearestBoundary } from '../editor/word-trim.js';

const endpoint = (id, action = '') => `/api/content/${encodeURIComponent(id)}/editor${action ? `/${action}` : ''}`;
const selected = (a, b) => a === b ? 'selected' : '';

// One command at a time. The server owns revision conflicts and durable history.
// No input/drag event can enqueue a render: only the explicit Apply action does.
// `embedded` (the full-screen editor's Cut step): the editor's header owns Apply, so the room shows none and
// reports every draft it paints through `onDraft`.
export async function mountEditRoom(el, detail, refresh, stillShown = () => true, { embedded = false, onDraft = null } = {}) {
  const id = detail.item.id;
  let draft;
  try{draft=await api('GET',endpoint(id));}catch(err){
    if(!err.details?.resettable)throw err;
    mount(el,html`<div class="alert danger" role="alert">${err.message}</div><p>Your saved versions and original media are intact. Reset the damaged draft to the applied version.</p><button class="btn" type="button" data-recover-draft>Reset draft</button>`);
    el.querySelector('[data-recover-draft]').onclick=async()=>{try{await api('POST',endpoint(id,'reset'),{rev:err.details.rev});await refresh();}catch(e){toast(e.message,'bad');}};
    return ()=>{};
  }
  let takes=draft.takes??[];
  let presets=await api('GET','/api/editor/presets');
  let cueData=await api('GET',`/api/content/${id}/editor/captions`).catch(()=>({cues:[]}));
  let voiceData=await api('GET',`/api/content/${id}/voice-candidates`).catch(()=>null);
  let media = await api('GET', `/api/editor/media?contentId=${encodeURIComponent(id)}`).catch(() => []);
  let chosen = draft.project.package.scenes[0]?.id;
  let busy = false;
  let disposed = false;
  let dragId = null;
  let lastTime = 0;
  let canvasMode = 'off';
  let tab = 'story';
  let error = '';
  let cleanupCanvas=null;
  let cleanupMotion=null;
  let motionEpoch=0;
  let cleanupTracks=null;
  let preview = await api('GET', `/api/content/${id}/preview`).catch(() => null);
  let reportedDraft = null;
  const alive = () => !disposed && stillShown();

  async function mutate(action, body = {}) {
    if (busy || !alive()) return;
    busy = true;
    error = '';
    const focused = el.querySelector('video');
    lastTime = focused?.currentTime ?? lastTime;
    paint();
    try {
      const result = await api('POST', endpoint(id, action), { rev: draft.rev, ...body });
      draft = result.draft ?? result;
      if(draft.takes)takes=draft.takes;
      if (action === 'apply' || action === 'restore') {
        toast(action === 'restore' ? 'Version restored. A fresh review is required.' : result.waitingFor ? `Draft applied. Waiting for ${result.waitingFor}.` : result.rejoining ? 'Draft applied. Takes join queued, then preview.' : 'Draft applied. Preview queued; a fresh review is required.');
        await refresh();
        return;
      }
    } catch (err) {
      error = `${err.message}${err.hint ? ` ${err.hint}` : ''}`;
      if (err.status === 409) {
        // Display the authoritative draft; never silently replay a command on someone else's edit.
        draft = await api('GET', endpoint(id)).catch(() => draft);
        error += ' Latest saved draft loaded. Check it before trying your change again.';
      }
    } finally {
      busy = false;
      if (alive()) paint();
    }
  }
  const command = (value) => mutate('command', { command: value });

  function paint() {
    if (!alive()) return;
    cleanupCanvas?.();cleanupCanvas=null;
    cleanupMotion?.();cleanupMotion=null;
    cleanupTracks?.();cleanupTracks=null;
    const thisMotion=++motionEpoch;
    // tell the editor header only when the draft itself changed, not on every scene click or seek
    const draftKey = `${draft.rev}|${draft.dirty}|${draft.stale}`;
    if (draftKey !== reportedDraft) { reportedDraft = draftKey; onDraft?.(draft); }
    const pkg = draft.project.package;
    if (!pkg.scenes.some((s) => s.id === chosen)) chosen = pkg.scenes[0]?.id;
    const scene = pkg.scenes.find((s) => s.id === chosen);
    const edits = pkg.editSettings ?? {};
    const measured = !draft.dirty && detail.render?.version_id === draft.baseVersionId;
    const segments = timelineOf(pkg, detail.render?.timings, { measured });
    const duration = segments.at(-1)?.end ?? 0;
    const music = {...state.settings?.production?.music,...edits.music};
    const captions = {...state.settings?.production?.captions,...edits.captions};
    const sfx = {...state.settings?.production?.sfx,...edits.sfx};
    const source = preview?.preview?.current ? preview.preview.url : detail.urls?.video;
    const lines = (pkg.takePlan?.lines ?? []).filter((l) => l.sceneId === chosen);
    const cues=edits.captions?.cues??cueData.cues??[];
    const point = pkg.takePlan?.points?.find((p) => p.sceneId === chosen);
    const waveformAssetId=pkg.voice?.narrationAssetId??pkg.presenter?.assetId;
    mount(el, html`<section class="edit-room" aria-label="Video editor">
      <div class="edit-toolbar"><div><strong>Edit room</strong><span class="badge ${draft.dirty ? 'warn' : 'good'}">${busy ? 'Saving…' : draft.dirty ? 'Draft saved' : 'Applied'}</span><span class="muted small">revision ${draft.rev}</span></div>
        <div class="row"><button class="btn sm" data-undo type="button" ${busy || !draft.canUndo ? 'disabled' : ''}>Undo</button><button class="btn sm" data-redo type="button" ${busy || !draft.canRedo ? 'disabled' : ''}>Redo</button>${embedded ? '' : html`<button class="btn btn-cta" data-apply type="button" ${busy || !draft.dirty || draft.stale ? 'disabled' : ''}>Apply &amp; preview</button>`}</div>
      </div>
      <p class="help">Changes autosave without rendering. Apply ${embedded ? '(in the editor header) ' : ''}makes one new version. The player shows the latest applied render.</p>
      ${draft.stale ? html`<div class="alert warn">Another editor changed the applied version. Keep this draft for comparison, or reset it to that version.</div>` : ''}
      ${error ? html`<div class="alert danger" role="alert">${error}</div>` : ''}
      <div class="edit-workspace">
        <aside class="edit-story" aria-label="Story and media"><div class="row"><button class="btn sm" data-view="story" aria-pressed="${tab === 'story'}">Story</button><button class="btn sm" data-view="media" aria-pressed="${tab === 'media'}">Media</button></div>
          ${tab === 'story' ? html`<ol class="edit-scenes">${pkg.scenes.map((s, i) => { const seg = segments.find((x) => x.id === s.id); return html`<li draggable="${!busy}" data-drag-scene="${s.id}"><button type="button" class="edit-scene ${chosen === s.id ? 'active' : ''}" data-scene="${s.id}" aria-pressed="${chosen === s.id}"><span class="small muted">${i + 1} · ${s.role}${seg ? ` · ${(seg.end - seg.start).toFixed(1)} s` : ''}</span><span>${s.narration}</span></button></li>`; })}</ol><p class="help">Drag points to reorder, or use the arrow buttons.</p>` : html`<label>Find media<input type="search" data-media-search placeholder="Name, kind or licence"></label><div class="edit-media-results">${media.map((a) => mediaCard(a,media))}</div><button class="btn sm" data-upload type="button">Import media</button>`}
        </aside>
        <div class="edit-preview"><div class="edit-screen">${source ? html`<video controls playsinline preload="metadata" src="${source}" aria-label="Latest applied video"></video>` : html`<p class="empty">Apply your draft to make a preview.</p>`}</div>
          <div class="edit-transport"><button class="btn sm" data-frame="-1" type="button" aria-label="Previous frame">← Frame</button><output data-clock>0.00 s</output><button class="btn sm" data-frame="1" type="button" aria-label="Next frame">Frame →</button></div>
          ${canvasControls(scene,Boolean(source))}
          ${scene?.broll?.kind==='motion' ? html`<div data-motion-canvas></div>`:''}
          <p class="help">${draft.dirty ? 'Draft changes are saved; they appear in the video after Apply.' : preview?.preview?.current ? 'Quick look: reduced resolution. Review the final render before approving.' : 'Latest full render.'}</p>
        </div>
        <aside class="edit-inspector" aria-label="Selected point controls">${scene ? html`
          <h3>Point ${pkg.scenes.indexOf(scene) + 1}</h3><p>${scene.narration}</p>
          <div class="row"><button class="btn sm" data-move="-1" type="button" ${busy || pkg.scenes.indexOf(scene) === 0 ? 'disabled' : ''}>↑ Up</button><button class="btn sm" data-move="1" type="button" ${busy || pkg.scenes.indexOf(scene) === pkg.scenes.length - 1 ? 'disabled' : ''}>↓ Down</button><button class="btn sm" data-remove type="button" ${busy || pkg.scenes.length <= 2 || ['hook','cta'].includes(scene.role) ? 'disabled' : ''}>Remove point</button></div>
          <label>Layout<select data-layout ${busy ? 'disabled' : ''}>${[['face','Face'],['split','Face + visual'],['cutaway','Full-screen visual']].map(([v,l]) => html`<option value="${v}" ${selected(v, scene.shot === 'cutaway' ? 'cutaway' : scene.layout ?? 'face')}>${l}</option>`)}</select></label>
          ${point && pkg.takePlan?.engine!=='lines' ? html`<label>Take<select data-take ${busy ? 'disabled' : ''}>${[point,...point.alternatives ?? []].map((p,i) => html`<option value="${i}">${p.takeId ?? 'No take'} · ${p.start?.toFixed(2)}–${p.end?.toFixed(2)}s ${i === 0 ? '(current)' : ''}</option>`)}</select></label>` : ''}
          ${lines.map((l) => html`<div class="edit-line"><span>${l.text}</span><span class="help">${l.status}</span><button class="btn sm" type="button" data-line="${l.id}" data-decision="${l.decision ? 'keep' : l.status === 'missing' ? 'leave' : 'drop'}" ${busy ? 'disabled' : ''}>${l.decision ? 'Put back' : 'Leave out'}</button></div>`)}
          ${/* [slice2-word-trim] M2 Slice 2 — word-boundary trim UI */ (() => {
            if (!point) return '';
            const trimTake = takes.find(t => t.id === point.takeId);
            if (!trimTake) return '';
            const eps = 0.001;
            const sceneWords = trimTake.words.filter(w => w.start >= point.start - eps && w.end <= point.end + eps);
            const excl = pkg.takePlan?.takeExcludes?.find(x => x.takeId === trimTake.id)?.ranges ?? [];
            // Snap boundaries: scene window edges + existing exclude range edges (all in ms for nearestBoundary).
            const snapMs = [point.start * 1000, point.end * 1000, ...excl.flatMap(r => [r.from * 1000, r.to * 1000])];
            return html`<details><summary>Trim — cut at a word</summary>
              <p class="help">Words from this scene's take. Click a word to trim at that point. Use Undo to bring it back.</p>
              ${sceneWords.length
                ? sceneWords.map(w => {
                    const excluded = excl.some(r => w.start >= r.from - eps && w.end <= r.to + eps);
                    const snap = nearestBoundary(w.start * 1000, snapMs) != null || nearestBoundary(w.end * 1000, snapMs) != null;
                    return html`<div class="word-trim-item${excluded ? ' excluded' : ''}">
                      <span>${w.text}</span><span class="small muted"> ${w.start.toFixed(2)}–${w.end.toFixed(2)}s${snap ? ' ·' : ''}</span>
                      <div class="row">
                        <button class="btn sm" data-trim-word-start="${w.index}" type="button" ${busy ? 'disabled' : ''}>Trim from here (start)</button>
                        <button class="btn sm" data-trim-word-end="${w.index}" type="button" ${busy ? 'disabled' : ''}>Trim to here (end)</button>
                      </div>
                    </div>`;
                  })
                : html`<p class="help">No transcript words found for this scene.</p>`}
            </details>`;
          })()}
          ` : ''}
          <details open><summary>Captions &amp; look</summary><label>Caption style<select data-caption-style><option value="chunk" ${selected(captions.style ?? 'chunk','chunk')}>Readable chunks</option><option value="kinetic" ${selected(captions.style,'kinetic')}>Kinetic emphasis</option></select></label><label>Caption size<input data-caption-size type="number" min="24" max="100" value="${captions.fontSize ?? 62}"></label><label>Card style<select data-card-style>${['auto','blue','pink','neo'].map((s) => html`<option value="${s}" ${selected(s,pkg.cardStyle ?? 'auto')}>${s}</option>`)}</select></label></details>
          <details><summary>Music &amp; sound</summary><label>Music<select data-music><option value="">No music</option>${media.filter((a) => a.kind === 'music' && !a.missing).map((a) => html`<option value="${a.id}" ${selected(a.id,music.assetId)}>${a.name}</option>`)}</select></label><label>Music level (dB)<input data-music-level type="number" min="-60" max="0" value="${music.volumeDb ?? -24}"></label><label>Music fade in (s)<input data-music-in type="number" min="0" max="10" step="0.1" value="${music.fadeIn ?? 0}"></label><label>Music fade out (s)<input data-music-out type="number" min="0" max="10" step="0.1" value="${music.fadeOut ?? 0}"></label><label class="check"><input data-sfx type="checkbox" ${sfx.enabled === true ? 'checked' : ''}>Sound effects</label><label>SFX level (dB)<input data-sfx-level type="number" min="-60" max="0" value="${sfx.volumeDb ?? 0}"></label><button class="btn sm" data-audio-save type="button" ${busy ? 'disabled' : ''}>Save audio settings</button></details>
          ${extraControls({draft,scene,cues,presets,busy,takes,voiceData})}
          <details><summary>Versions &amp; recovery</summary><p class="help">Restore makes a new version and requires review again.</p>${detail.versions.map((v) => html`<div class="row small">v${v.version_no} · ${v.change_note ?? createdByLabel(v.created_by)}<button class="btn sm" data-restore="${v.id}" type="button" ${busy || draft.dirty || v.id === draft.baseVersionId ? 'disabled' : ''}>Restore</button></div>`)}<button class="btn sm" data-reset type="button" ${busy ? 'disabled' : ''}>Reset draft to applied version</button></details>
        </aside>
      </div>
      <section class="edit-timeline" aria-label="Story timeline"><div class="spread"><strong>Story timeline</strong><span class="help">${measured ? 'Measured timing' : 'Estimated timing'} · ${duration.toFixed(1)} s</span></div><div class="edit-track">${segments.map((s) => html`<button draggable="${!busy}" data-drag-scene="${s.id}" class="edit-clip ${chosen === s.id ? 'active' : ''}" data-seek-scene="${s.id}" data-clip-start="${s.start}" data-clip-end="${s.end}" type="button"><strong>${s.role}</strong><small>${s.start.toFixed(1)}–${s.end.toFixed(1)} s</small></button>`)}</div><label class="sr-only" for="edit-playhead-${id}">Playhead</label><input id="edit-playhead-${id}" data-playhead type="range" min="0" max="${duration}" step="0.01" value="0">${timelineTracks({segments,cues,music,sfx,timings:detail.render?.timings,measured,waveformAssetId})}<p class="help">Drag scene blocks to reorder. Split and source trim are in the selected point controls. Only Apply queues work.</p></section>
    </section>`);
    const bind = (selector, event, fn) => el.querySelectorAll(selector).forEach((node) => node.addEventListener(event, fn));
    wireExtraControls(el,{id,draft,scene,cues,presets,takes,voiceData,command,mutate,refresh,refreshPresets:async()=>{presets=await api('GET','/api/editor/presets');paint();}});
    cleanupCanvas=wireCanvasControls(el,{draft,scene,command,mode:canvasMode,onMode:(m)=>{canvasMode=m;}});
    const motionHost=el.querySelector('[data-motion-canvas]');
    if(motionHost&&!busy)mountMotionCanvas(motionHost,{contentId:id,sceneId:scene.id,draft,onCommand:command,current:()=>alive()&&motionEpoch===thisMotion}).then(cleanup=>{if(alive()&&motionEpoch===thisMotion)cleanupMotion=cleanup;else cleanup?.();}).catch(err=>{if(alive()&&motionEpoch===thisMotion)mount(motionHost,html`<p class="help">Motion preview: ${err.message}</p>`);});
    bind('[data-undo]', 'click', () => mutate('undo'));
    bind('[data-redo]', 'click', () => mutate('redo'));
    bind('[data-apply]', 'click', () => mutate('apply'));
    bind('[data-reset]', 'click', () => {
      if (draft.dirty && !window.confirm('Discard all unapplied draft changes and their undo history? The applied version and original media stay intact.')) return;
      mutate('reset');
    });
    bind('[data-restore]', 'click', (e) => mutate('restore', { versionId: e.currentTarget.dataset.restore }));
    bind('[data-view]', 'click', (e) => { tab = e.currentTarget.dataset.view; paint(); });
    bind('[data-scene]', 'click', (e) => { chosen = e.currentTarget.dataset.scene; paint(); });
    bind('[data-move]', 'click', (e) => command({ type: 'point.move', sceneId: chosen, toIndex: pkg.scenes.findIndex((s) => s.id === chosen) + Number(e.currentTarget.dataset.move) }));
    bind('[data-remove]', 'click', () => command({ type: 'point.remove', sceneId: chosen }));
    bind('[data-layout]', 'change', (e) => command({ type: 'scene.layout', sceneId: chosen, layout: e.currentTarget.value }));
    bind('[data-take]', 'change', (e) => { const p = [point,...point.alternatives ?? []][Number(e.currentTarget.value)]; if (p?.takeId) command({ type: 'take.switch', sceneId: chosen, takeId: p.takeId, start: p.start, end: p.end }); });
    bind('[data-line]', 'click', (e) => command({ type: 'line.decision', lineId: e.currentTarget.dataset.line, decision: e.currentTarget.dataset.decision === 'keep' ? null : e.currentTarget.dataset.decision }));
    bind('[data-caption-style]', 'change', (e) => command({ type: 'captions.set', style: e.currentTarget.value }));
    bind('[data-caption-size]', 'change', (e) => command({ type: 'captions.set', fontSize: Number(e.currentTarget.value) }));
    bind('[data-card-style]', 'change', (e) => command({ type: 'style.set', cardStyle: e.currentTarget.value }));
    // [slice2-word-trim] M2 Slice 2 — word-boundary trim; confirm if a story line would be dropped.
    async function trimAtWord(wordIndex, side) {
      const sceneIndex = pkg.scenes.indexOf(scene);
      await command({ type: 'trim.atWord', sceneIndex, wordIndex, side });
      if (error && /poori story line|confirmDropLine/i.test(error)) {
        const msg = error.replace(/confirmDropLine.*$/i, '').trim();
        if (window.confirm(`${msg}\n\nLine hataane ke liye OK dabao.`)) {
          await command({ type: 'trim.atWord', sceneIndex, wordIndex, side, confirmDropLine: true });
        }
      }
    }
    bind('[data-trim-word-start]', 'click', (e) => trimAtWord(Number(e.currentTarget.dataset.trimWordStart), 'start'));
    bind('[data-trim-word-end]', 'click', (e) => trimAtWord(Number(e.currentTarget.dataset.trimWordEnd), 'end'));
    bind('[data-audio-save]', 'click', async () => {
      const value = (selector) => el.querySelector(selector).value;
      const musicCommand = { type:'music.set',assetId:value('[data-music]') || null,volumeDb:Number(value('[data-music-level]')),fadeIn:Number(value('[data-music-in]')),fadeOut:Number(value('[data-music-out]')) };
      const sfxCommand = { type:'sfx.set',enabled:el.querySelector('[data-sfx]').checked,volumeDb:Number(value('[data-sfx-level]')) };
      await command(musicCommand);
      if (!error) await command(sfxCommand);
    });
    bind('[data-upload]', 'click', () => openAssetUpload(detail.item, async () => { media = await api('GET', `/api/editor/media?contentId=${id}`); paint(); }));
    bind('[data-media-search]', 'input', (e) => { const q = e.currentTarget.value.toLowerCase().trim(); el.querySelectorAll('[data-search]').forEach((a) => { a.hidden = !a.dataset.search.includes(q); }); });
    bind('[data-relink]','click',(e)=>{const assetId=e.currentTarget.dataset.relink;const replacementAssetId=el.querySelector(`[data-relink-target="${CSS.escape(assetId)}"]`).value;command({type:'asset.relink',assetId,replacementAssetId});});
    bind('[data-drag-scene]', 'dragstart', (e) => { dragId = e.currentTarget.dataset.dragScene; e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; });
    bind('[data-drag-scene]', 'dragover', (e) => e.preventDefault());
    bind('[data-drag-scene]', 'drop', (e) => { e.preventDefault(); const target = e.currentTarget.dataset.dragScene; if (dragId && target !== dragId) command({ type:'point.move',sceneId:dragId,toIndex:pkg.scenes.findIndex((s) => s.id === target) }); dragId = null; });
    const video = el.querySelector('video');
    cleanupTracks=wireTimelineTracks(el,video,{measured,current:alive});
    const syncPlaying = (t) => {
      const lastSeg = segments.at(-1);
      const playingId = (segments.find((s) => t >= s.start && t < s.end) ?? (lastSeg && t >= lastSeg.start ? lastSeg : null))?.id ?? null;
      el.querySelectorAll('.edit-clip[data-seek-scene]').forEach((n) => n.classList.toggle('is-playing', n.dataset.seekScene === playingId));
      el.querySelectorAll('.edit-scene[data-scene]').forEach((n) => n.classList.toggle('is-playing', n.dataset.scene === playingId));
      el.querySelectorAll('.edit-track-event[data-event-start]').forEach((n) => {
        const a = Number(n.dataset.eventStart);
        const b = Number(n.dataset.eventEnd);
        n.classList.toggle('is-playing', Number.isFinite(a) && Number.isFinite(b) && t >= a && t < b);
      });
    };
    const seek = (time) => { if (video && Number.isFinite(video.duration)) video.currentTime = Math.min(video.duration, Math.max(0,time)); };
    if (video) {
      video.addEventListener('loadedmetadata', () => { seek(lastTime); syncPlaying(lastTime); }, { once: true });
      video.addEventListener('timeupdate', () => { lastTime = video.currentTime; el.querySelector('[data-clock]').textContent = `${lastTime.toFixed(2)} s`; el.querySelector('[data-playhead]').value = lastTime; syncPlaying(lastTime); });
    }
    syncPlaying(lastTime);
    bind('[data-playhead]', 'input', (e) => seek(Number(e.currentTarget.value)));
    bind('[data-frame]', 'click', (e) => { video?.pause(); if (video&&Number.isFinite(video.duration)) seek(frameTime(video.currentTime, Number(e.currentTarget.dataset.frame), fpsOf(detail.render?.probe?.streams?.find((s) => s.codec_type === 'video')?.r_frame_rate), video.duration)); });
    bind('[data-seek-scene]', 'click', (e) => { chosen = e.currentTarget.dataset.seekScene; const target = segments.find((s) => s.id === chosen); lastTime = target?.start ?? 0; paint(); });
    if(busy)el.querySelectorAll('button,input,select,textarea').forEach(node=>{node.disabled=true;});
  }
  paint();
  return () => { disposed = true; motionEpoch++;cleanupTracks?.();cleanupMotion?.();cleanupCanvas?.();el.querySelector('video')?.pause(); };
}
