// The six steps of the full-screen editor (#/editor/<id>). Each step reuses the panel the video page already had —
// Edit room, hooks, covers, formats — so there is one way to do each job. Captions and Sounds are small panels that
// send the Edit room's own commands to the same draft: nothing renders until Apply.
// Slice 8 (M2): a 7th step "Effects" (Hinglish: "Effects") manages move_timelines and shows the live preview overlay.
import { api, html, raw, mount, remount, toast, state } from '../lib.js';
import { settingsHref, videoHref } from '../app-links.js';
import { STEP_DESCS } from '../strings.js';
import { timelineOf } from '../editor-model.js';
import { timelineTracks, wireTimelineTracks } from './studio-editroom-tracks.js';
import { mountEditRoom } from './studio-editroom.js';
import { hooksCard, wireHooksCard } from './studio-hooks.js';
import { mountCovers } from './studio-covers.js';
import { mountDelivery } from './studio-delivery.js';
// Slice 3 (M2): on-canvas overlay for the full-screen editor preview.
import { mountCanvasOverlay } from './editor-canvas-overlay.js';
// Phase 5 (31 Oct 2026): engine chip labels for voice take audition panel.
import { engineChipLabel } from '../voice-strings.js';

export const STEPS = [
  { key: 'cut',      label: 'Cut',      hint: STEP_DESCS.cut },
  { key: 'captions', label: 'Captions', hint: STEP_DESCS.captions },
  { key: 'hook',     label: 'Hook',     hint: STEP_DESCS.hook },
  { key: 'sounds',   label: 'Sounds',   hint: STEP_DESCS.sounds },
  { key: 'cover',    label: 'Cover',    hint: STEP_DESCS.cover },
  { key: 'export',   label: 'Export',   hint: STEP_DESCS.export },
  { key: 'effects',  label: 'Effects',  hint: STEP_DESCS.effects },
];

// Caption layout = style (+ kinetic variant); highlight = how the spoken word stands out (src/media/captions.js).
const LAYOUTS = [
  ['chunk', 'Readable chunks', 'A few words at a time'],
  ['kinetic-word', 'One word', 'One word at a time, it pops'],
  ['kinetic-phrase', 'Phrase', 'The word said + the next one in grey'],
];
const HIGHLIGHTS = [
  ['colour', 'Coloured word', 'The word said turns yellow'],
  ['highlighter', 'Highlighter', 'A marker box behind it'],
  ['box', 'Word box', 'A dark box follows each word'],
  ['underline', 'Underline', 'A line under the word'],
  ['none', 'None', 'Plain captions'],
];
const endpoint = (id, action = '') => `/api/content/${encodeURIComponent(id)}/editor${action ? `/${action}` : ''}`;
const selected = (a, b) => (a === b ? 'selected' : '');

/** One draft command; a 409 means someone else changed the draft, so the caller reloads instead of replaying. */
async function sendCommand(id, draft, command) {
  try {
    return { draft: await api('POST', endpoint(id, 'command'), { rev: draft.rev, command }), error: '' };
  } catch (err) {
    if (err.status !== 409) return { draft, error: `${err.message}${err.hint ? ` ${err.hint}` : ''}` };
    return { draft: await api('GET', endpoint(id)).catch(() => draft), error: 'The draft changed elsewhere; the latest saved draft is loaded. Check it, then try again.' };
  }
}

/** The draft's timeline under a step's controls, played against the step's own preview video. */
function trackStrip(d, draft, cues) {
  const pkg = draft.project.package;
  const edits = pkg.editSettings ?? {};
  const measured = !draft.dirty && d.render?.version_id === draft.baseVersionId;
  return {
    measured,
    markup: timelineTracks({
      segments: timelineOf(pkg, d.render?.timings, { measured }), cues,
      music: { ...state.settings?.production?.music, ...edits.music }, sfx: { ...state.settings?.production?.sfx, ...edits.sfx },
      timings: d.render?.timings, measured, waveformAssetId: pkg.voice?.narrationAssetId ?? pkg.presenter?.assetId,
    }),
  };
}

/** A small draft-backed panel: loads the draft, paints `body(draft, cueData)`, wires `bind(el, run, draft, cueData)`; run(command) saves it.
 * cueData is { cues, source } from the captions endpoint, passed to body and bind so they can render cue rows
 * without reaching into mountDraftPanel's closure (body/bind are defined outside this function).
 */
async function mountDraftPanel(el, ctx, { title, help, body, bind, withTrack = true, afterSave = null }) {
  const { d, current, onDraft } = ctx;
  const id = d.item.id;
  let draft = await api('GET', endpoint(id));
  const cueData = withTrack ? await api('GET', `/api/content/${encodeURIComponent(id)}/editor/captions`).catch(() => ({ cues: [] })) : null;
  let busy = false;
  let error = '';
  let cleanupTrack = null;
  const alive = () => current();
  const run = async (command) => {
    if (busy || !alive()) return;
    busy = true;
    paint();
    const result = await sendCommand(id, draft, command);
    draft = result.draft;
    error = result.error;
    busy = false;
    if (!alive()) return;
    if (!error) toast('Saved to the draft. Apply to see it in the video.');
    onDraft?.(draft);
    if (!error && afterSave) { await afterSave(); return; }
    paint();
  };
  function paint() {
    if (!alive()) return;
    cleanupTrack?.();
    cleanupTrack = null;
    const strip = withTrack ? trackStrip(d, draft, draft.project.package.editSettings?.captions?.cues ?? cueData.cues ?? []) : null;
    remount(el, html`<div class="ew-step-card">
      <h2>${title}</h2><p class="help">${help}</p>
      ${error ? html`<div class="alert danger" role="alert">${error}</div>` : ''}
      <fieldset class="ew-controls" ${busy ? 'disabled' : ''}>${body(draft, cueData)}</fieldset>
      ${strip ? html`<div class="ew-track">${strip.markup}</div>` : ''}
    </div>`);
    bind(el, run, draft, cueData);
    if (strip) cleanupTrack = wireTimelineTracks(el.querySelector('.ew-track'), ctx.previewVideo(), { measured: strip.measured, current: alive });
  }
  if (alive()) onDraft?.(draft);
  paint();
  return () => { cleanupTrack?.(); };
}

// Slice 3 (M2): canvas overlay state shared between mountDraftPanel bind calls and the
// overlay itself. mountDraftPanel calls bind() on every paint; the overlay captures run
// and draft via closures so it always uses the latest without being re-mounted.
async function captionsStep(el, ctx) {
  // Refs updated on every bind() call so the overlay always reads the latest draft/run.
  let _run = null;
  let _draft = null;

  const panelCleanup = await mountDraftPanel(el, ctx, {
    title: 'Captions',
    help: 'Word timing comes from the voice. Choose how the words appear; the change goes to the draft.',
    body: (draft, cueData) => {
      const setup = state.settings?.production?.captions ?? {};
      const c = { ...setup, ...draft.project.package.editSettings?.captions };
      const variant = c.kinetic?.variant ?? setup.kinetic?.variant ?? 'phrase';
      const layout = (c.style ?? 'chunk') === 'kinetic' ? `kinetic-${variant}` : 'chunk';
      const highlight = c.highlightStyle ?? 'colour';

      // Slice 4 (M2): caption timing editor. Cues come from the custom cues set via captions.set,
      // or from the latest render's SRT (loaded as cueData passed in from mountDraftPanel). The
      // overrides table shows the current draft state — a set override shows its edited time.
      const cues = draft.project.package.editSettings?.captions?.cues ?? cueData?.cues ?? [];
      const staleWarning = cueData?.source === 'stale-render'
        ? html`<p class="help ew-cue-stale">These timings are from an older render — make a new render, then edit.</p>`
        : '';
      const cueSection = cues.length
        ? html`${staleWarning}<div class="ew-cue-list" aria-label="Caption cue timings">
            ${cues.map((_, i) => html`
              <div class="ew-cue-row" data-cue-idx="${i}">
                <span class="ew-cue-num">${i + 1}</span>
                <span class="ew-cue-times">
                  <label>Start (s)
                    <button class="ew-nudge" type="button" data-nudge="s-" data-idx="${i}" aria-label="Start −0.1s">−</button>
                    <input class="ew-cue-t" type="number" step="0.1" min="0" max="36000" data-cue-s="${i}" aria-label="Start second">
                    <button class="ew-nudge" type="button" data-nudge="s+" data-idx="${i}" aria-label="Start +0.1s">+</button>
                  </label>
                  <label>End (s)
                    <button class="ew-nudge" type="button" data-nudge="e-" data-idx="${i}" aria-label="End −0.1s">−</button>
                    <input class="ew-cue-t" type="number" step="0.1" min="0" max="36000" data-cue-e="${i}" aria-label="End second">
                    <button class="ew-nudge" type="button" data-nudge="e+" data-idx="${i}" aria-label="End +0.1s">+</button>
                  </label>
                </span>
                <input class="ew-cue-txt" type="text" maxlength="400" data-cue-t="${i}" aria-label="Caption text">
                <button class="btn small ew-cue-seek" type="button" data-cue-seek="${i}" aria-label="Preview cue ${i + 1}">Play</button>
                <button class="btn" type="button" data-cue-save="${i}">Apply</button>
              </div>`)}
          </div>`
        : html`<p class="help ew-cue-empty">Caption timings will be available after rendering. Make a render first.</p>`;

      return html`
        <h3 class="ew-sub">Layout</h3>
        <div class="ew-choice" role="radiogroup" aria-label="Caption layout">
          ${LAYOUTS.map(([v, l, h]) => html`
            <label class="ew-option ${layout === v ? 'on' : ''}"><input type="radio" name="ew-cap-layout" value="${v}" data-cap-layout ${layout === v ? 'checked' : ''}><strong>${l}</strong><span class="help">${h}</span></label>`)}
        </div>
        <h3 class="ew-sub">Highlight</h3>
        ${layout === 'chunk' ? html`<div class="ew-choice ew-choice-5" role="radiogroup" aria-label="How the spoken word stands out">
          ${HIGHLIGHTS.map(([v, l, h]) => html`
            <label class="ew-option ${highlight === v ? 'on' : ''}"><input type="radio" name="ew-cap-hl" value="${v}" data-cap-hl ${highlight === v ? 'checked' : ''}><span class="ew-hl-sample" data-hl="${v}" aria-hidden="true">Skim <b>in</b> 6</span><strong>${l}</strong><span class="help">${h}</span></label>`)}
        </div>` : html`<p class="help">Kinetic captions show the spoken word with a pop and key words in the accent serif.</p>`}
        <label>Caption size<input data-cap-size type="number" min="24" max="100" value="${c.fontSize ?? 62}"></label>
        <h3 class="ew-sub">Caption timings</h3>
        ${cueSection}`;
    },
    bind: (el, run, draft, cueData) => {
      _run = run; _draft = draft; // keep refs for the overlay
      el.querySelectorAll('[data-cap-layout]').forEach((r) => r.addEventListener('change', (e) => {
        const v = e.currentTarget.value;
        run(v === 'chunk' ? { type: 'captions.set', style: 'chunk' } : { type: 'captions.set', style: 'kinetic', kinetic: { variant: v.slice('kinetic-'.length) } });
      }));
      el.querySelectorAll('[data-cap-hl]').forEach((r) => r.addEventListener('change', (e) => run({ type: 'captions.set', highlightStyle: e.currentTarget.value })));
      el.querySelector('[data-cap-size]')?.addEventListener('change', (e) => run({ type: 'captions.set', fontSize: Number(e.currentTarget.value) }));

      // Slice 4: populate cue row values (text set via .value, never via HTML, to avoid injection).
      const cues = draft.project.package.editSettings?.captions?.cues ?? cueData?.cues ?? [];
      const overrides = draft.project.package.editSettings?.captionOverride ?? [];
      cues.forEach((cue, i) => {
        const ov = overrides.find((o) => o.cueIndex === i);
        const sEl = el.querySelector(`[data-cue-s="${i}"]`);
        const eEl = el.querySelector(`[data-cue-e="${i}"]`);
        const tEl = el.querySelector(`[data-cue-t="${i}"]`);
        if (sEl) sEl.value = (ov ? ov.startMs / 1000 : cue.start).toFixed(1);
        if (eEl) eEl.value = (ov ? ov.endMs / 1000 : cue.end).toFixed(1);
        if (tEl) tEl.value = ov ? ov.text : (cue.text ?? '');
      });
      // ±0.1 s nudge buttons
      el.querySelectorAll('[data-nudge]').forEach((btn) => btn.addEventListener('click', () => {
        const i = btn.dataset.idx;
        const code = btn.dataset.nudge;       // 's-', 's+', 'e-', 'e+'
        const inp = el.querySelector(code.startsWith('s') ? `[data-cue-s="${i}"]` : `[data-cue-e="${i}"]`);
        if (inp) inp.value = Math.max(0, Number(inp.value) + (code.endsWith('+') ? 0.1 : -0.1)).toFixed(1);
      }));
      // Jump preview player to cue start so timing nudges can be checked right away
      el.querySelectorAll('[data-cue-seek]').forEach((btn) => btn.addEventListener('click', () => {
        const i = Number(btn.dataset.cueSeek);
        const sEl = el.querySelector(`[data-cue-s="${i}"]`);
        const vid = ctx.previewVideo?.();
        if (!sEl || !vid) return;
        const t = Math.max(0, Number(sEl.value) - 0.05);
        if (!Number.isFinite(t)) return;
        const seekAndPlay = () => {
          vid.currentTime = Number.isFinite(vid.duration) ? Math.min(vid.duration, t) : t;
          vid.play?.().catch(() => {});
        };
        if (vid.readyState >= 1 || Number.isFinite(vid.duration)) seekAndPlay();
        else { vid.addEventListener('loadedmetadata', seekAndPlay, { once: true }); vid.load?.(); }
      }));
      // Save buttons: send caption.override command through the draft API
      el.querySelectorAll('[data-cue-save]').forEach((btn) => btn.addEventListener('click', () => {
        const i = Number(btn.dataset.cueSave);
        const sEl = el.querySelector(`[data-cue-s="${i}"]`);
        const eEl = el.querySelector(`[data-cue-e="${i}"]`);
        const tEl = el.querySelector(`[data-cue-t="${i}"]`);
        if (!sEl || !eEl || !tEl) return;
        const text = tEl.value.trim();
        if (!text) return;
        run({ type: 'caption.override', cueIndex: i, startMs: Math.round(Number(sEl.value) * 1000), endMs: Math.round(Number(eEl.value) * 1000), text });
      }));
    },
  });

  // Slice 3 (M2): mount on-canvas overlay over the preview video.
  // The overlay reads the draft and sends caption.position via the refs updated on each bind().
  let cleanupOverlay = null;
  const previewEl = ctx.previewVideo()?.parentElement;
  if (previewEl) {
    cleanupOverlay = mountCanvasOverlay(previewEl, {
      getDraft: () => _draft,
      getSceneId: () => null,           // captions step: global caption, not per-scene
      onCommand: (cmd) => _run?.(cmd),  // sends through the draft — no queued render
    });
  }

  return () => {
    panelCleanup?.();
    cleanupOverlay?.();
  };
}

// Slice 5 (29 Oct 2026): voice audition row — one per narration unit.
// Served through the existing owned-media URL that listVoiceCandidates returns.
function voiceAuditionPanel(vc, draft) {
  if (!vc?.available) {
    // Issue 3 fix (30 Oct 2026): if the server flags stalePicks, the user edited the script after
    // making voice picks.  The picks are unresolvable until a new voice run is imported.
    if (vc?.stalePicks) {
      return html`<div class="alert warn ew-va-stale" role="alert" data-va-stale>
        <strong>Voice takes are outdated</strong> — the script changed, record new takes.
      </div>`;
    }
    return vc ? html`<p class="help ew-va-empty">No voice candidates found for this video. They will appear after a new run.</p>` : '';
  }
  const picks = draft.project.package.voice?.pickedSeeds ?? [];
  const pickedSeed = (unit) => picks.find((p) => p.unitId === unit.id)?.seed ?? null;
  const effectiveId = (unit) => {
    const ps = pickedSeed(unit);
    if (ps != null) return unit.candidates.find((c) => c.seed === ps)?.id ?? unit.selectedCandidateId;
    return unit.selectedCandidateId;
  };
  return html`
    <h3 class="ew-sub" id="ew-va-heading">Voice — choose a take</h3>
    <p class="help">Listen to each line, then click "Use this one". Narration joins after applying.</p>
    <div class="ew-va" aria-labelledby="ew-va-heading">${vc.units.map((unit) => {
      const active = effectiveId(unit);
      const ps = pickedSeed(unit);
      return html`<div class="ew-va-row" data-va-unit="${unit.id}">
        <p class="ew-va-text">${unit.text}</p>
        <div class="ew-va-cands">${unit.candidates.map((c, i) => {
          const on = c.id === active;
          const isSmartPick = unit.smartPickSeed != null && c.seed === unit.smartPickSeed;
          const isManualDifferent = isSmartPick && ps != null && ps !== unit.smartPickSeed;
          // Phase 5 (31 Oct 2026): engine chip — shows which engine made this take.
          // c.engine is set for 4b dual-engine merges; falls back to the run-level engine.
          const chipLabel = engineChipLabel(c.engine ?? vc.runEngine ?? 'indicf5');
          return html`<div class="ew-va-cand${on ? ' on' : ''}" data-va-cand="${c.id}">
            ${c.url ? html`<audio class="ew-va-audio" src="${c.url}" preload="none" controls aria-label="Take ${i + 1}"></audio>` : html`<span class="help">File not found</span>`}
            <div class="ew-va-actions">
              <button class="btn small${on ? ' primary' : ''}" type="button"
                data-va-pick data-pick-unit="${unit.id}" data-pick-seed="${c.seed}"
                aria-pressed="${on ? 'true' : 'false'}"
                ${!c.url ? 'disabled' : ''}>${on ? 'Use this ✓' : 'Use this'}</button>
              ${isSmartPick && !isManualDifferent ? html`<span class="ew-va-ai" title="P2's choice too">AI pick</span>` : ''}
              <span class="voice-engine-chip">${chipLabel}</span>
            </div>
          </div>`;
        })}</div>
      </div>`;
    })}</div>`;
}

async function soundsStep(el, ctx) {
  const id = ctx.d.item.id;
  const [media, vc] = await Promise.all([
    api('GET', `/api/editor/media?contentId=${encodeURIComponent(id)}`).catch(() => []),
    api('GET', `/api/content/${encodeURIComponent(id)}/voice-candidates`).catch(() => null),
  ]);
  return mountDraftPanel(el, ctx, {
    title: 'Sounds',
    help: html`Music dips by itself whenever you speak (ducking is always on); sound effects mark the cuts. Levels are in dB (0 = full).
      Voice clean-up: ${state.settings?.production?.cleanup?.enabled ? 'on' : 'off'} · AI noise removal: ${state.settings?.cloud?.voiceEnhance ? 'on' : 'off'} (<a href="${settingsHref('sound', { v1: '' })}">Settings</a>).`,
    body: (draft) => {
      const edits = draft.project.package.editSettings ?? {};
      const music = { ...state.settings?.production?.music, ...edits.music };
      const sfx = { ...state.settings?.production?.sfx, ...edits.sfx };
      // Slice 6 (M2): mute checkboxes silence tracks for this video only (voice never affected).
      // Fades: 0–5 s, step 0.5 s, clamped to duration/2 at render time (audioFades in edit-settings.js).
      return html`
        <label>Music<select data-music><option value="">No music</option>${media.filter((a) => a.kind === 'music' && !a.missing).map((a) => html`<option value="${a.id}" ${selected(a.id, music.assetId)}>${a.name}</option>`)}</select></label>
        <label class="check"><input data-music-mute type="checkbox" ${music.mute ? 'checked' : ''}>Mute music (voice and effects stay unchanged)</label>
        <div class="ew-grid">
          <label>Music level (dB)<input data-music-level type="number" min="-60" max="0" value="${music.volumeDb ?? -24}"></label>
          <label>Fade in (s)<input data-music-in type="number" min="0" max="5" step="0.5" value="${music.fadeIn ?? 0}"></label>
          <label>Fade out (s)<input data-music-out type="number" min="0" max="5" step="0.5" value="${music.fadeOut ?? 0}"></label>
        </div>
        <label class="check"><input data-sfx-mute type="checkbox" ${sfx.mute ? 'checked' : ''}>Mute sound effects</label>
        <label class="check"><input data-sfx type="checkbox" ${sfx.enabled === true ? 'checked' : ''}>Sound effects on cuts</label>
        <label>Effects level (dB)<input data-sfx-level type="number" min="-60" max="0" value="${sfx.volumeDb ?? 0}"></label>
        <button class="btn" type="button" data-audio-save>Save sounds</button>
        ${voiceAuditionPanel(vc, draft)}`;
    },
    bind: (el, run) => {
      el.querySelector('[data-audio-save]')?.addEventListener('click', async () => {
        // read every field first: the first command repaints the panel from the draft
        const value = (s) => el.querySelector(s).value;
        // Slice 6 (M2): include mute + fades; voice track is never touched by these flags.
        const music = { type: 'music.set', assetId: value('[data-music]') || null, volumeDb: Number(value('[data-music-level]')), fadeIn: Number(value('[data-music-in]')), fadeOut: Number(value('[data-music-out]')), mute: el.querySelector('[data-music-mute]').checked };
        const sfx = { type: 'sfx.set', enabled: el.querySelector('[data-sfx]').checked, volumeDb: Number(value('[data-sfx-level]')), mute: el.querySelector('[data-sfx-mute]').checked };
        await run(music);
        await run(sfx);
      });
      // Slice 5: "Use this" buttons send voice.pick commands through the draft.
      el.querySelectorAll('[data-va-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          run({ type: 'voice.pick', unitId: btn.dataset.pickUnit, seed: Number(btn.dataset.pickSeed) });
        });
      });
    },
  });
}

/** Cut = a Pauses card (his own recordings only) above the Edit room. A pause change reloads the step, so the Edit
 *  room starts from the new draft revision instead of meeting a conflict on its next command. */
async function cutStep(el, ctx) {
  mount(el, html`<div class="ew-cut-tools"></div><div class="ew-cut-room"></div>`);
  const draft = await api('GET', endpoint(ctx.d.item.id));
  let cleanupTools = () => {};
  if (draft.project.package.takePlan) {
    const tighten = state.settings?.production?.tighten;
    cleanupTools = await mountDraftPanel(el.querySelector('.ew-cut-tools'), ctx, {
      title: 'Pauses',
      help: html`Gaps between your sentences, longer or shorter. Your voice is never sped up. Jump cuts in Settings: ${tighten?.enabled ? `on, longest pause ${tighten.maxPause} s` : 'off'} (<a href="${settingsHref('sound', { v1: '' })}">change</a>).`,
      withTrack: false,
      afterSave: ctx.refresh,
      body: (d) => {
        const scales = d.project.package.takePlan?.pauseScales ?? {};
        const base = d.project.package.takePlan?.pauseScale ?? 1;
        const slider = (key, label) => html`<label>${label} <output data-pause-out="${key}">x${(scales[key] ?? base).toFixed(2)}</output>
          <input data-pause="${key}" type="range" min="0.6" max="1.4" step="0.05" value="${scales[key] ?? base}" aria-describedby="ew-pause-help"></label>`;
        return html`${slider('face', 'Over your face')}${slider('broll', 'Over B-roll')}
          <p class="help" id="ew-pause-help">x0.6 = tighter, x1.0 = as learned, x1.4 = looser.</p>
          <button class="btn" type="button" data-pause-save>Save pauses</button>`;
      },
      bind: (panel, run) => {
        panel.querySelectorAll('[data-pause]').forEach((s) => s.addEventListener('input', (e) => { panel.querySelector(`[data-pause-out="${e.currentTarget.dataset.pause}"]`).textContent = `x${Number(e.currentTarget.value).toFixed(2)}`; }));
        panel.querySelector('[data-pause-save]')?.addEventListener('click', () => run({ type: 'pauses.set', face: Number(panel.querySelector('[data-pause=face]').value), broll: Number(panel.querySelector('[data-pause=broll]').value) }));
      },
    });
  }
  const cleanupRoom = (await mountEditRoom(el.querySelector('.ew-cut-room'), ctx.d, ctx.refresh, ctx.current, { embedded: true, onDraft: ctx.onDraft })) ?? (() => {});
  return () => { cleanupTools?.(); cleanupRoom(); };
}

async function hookStep(el, { d, refresh, current }) {
  mount(el, html`<div class="empty">Loading hook options…</div>`);
  const data = await api('GET', `/api/content/${encodeURIComponent(d.item.id)}/hooks`);
  if (!current()) return () => {};
  remount(el, html`<div class="ew-step-card"><h2>Hook</h2><p class="help">The first 3 seconds decide if people stay. Pick the opening line.</p>${raw(hooksCard(d.item, data))}</div>`);  // hooksCard returns built markup as a string
  wireHooksCard(el, d.item, data, refresh);
  return () => {};
}

async function exportStep(el, { d, refresh, current }) {
  const approved = ['approved', 'scheduled', 'published', 'failed'].includes(d.item.state) && d.item.approved_version_id && !d.reviewRequired;
  remount(el, html`<div class="ew-step-card"><h2>Export</h2>
    <p class="help">${approved ? 'Make the upload package, or other sizes below.' : 'Approve the video on its page first; the package is made from the approved version.'}</p>
    ${approved ? html`<button class="btn primary" type="button" data-ew-export>Export package</button><pre class="ew-export-dir" hidden></pre>` : html`<a class="btn" href="${videoHref(d.item.id)}">Go to approval</a>`}
    <div class="ew-delivery"></div></div>`);
  el.querySelector('[data-ew-export]')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const x = await api('POST', `/api/content/${encodeURIComponent(d.item.id)}/export`);
      const pre = el.querySelector('.ew-export-dir');
      pre.textContent = x.dir;
      pre.hidden = false;
      toast('Export ready (exported, not published).');
    } catch (err) { toast(err.message, 'bad'); } finally { if (current()) e.currentTarget.disabled = false; }
  });
  const delivery = el.querySelector('.ew-delivery');
  try {
    return (await mountDelivery(delivery, d, refresh, current)) ?? (() => {});
  } catch (err) {
    // the export part above still works when the formats panel cannot load
    if (current()) mount(delivery, html`<div class="alert warn small">Other sizes could not load: ${err.message}</div>`);
    return () => {};
  }
}

/** Cover = the video page's covers panel inside the same step card as the other steps. */
async function coverStep(el, { d, jobs, refresh, current }) {
  mount(el, html`<div class="ew-step-card"><h2>Cover</h2><div class="ew-cover"></div></div>`);
  return (await mountCovers(el.querySelector('.ew-cover'), d, jobs, refresh, current)) ?? (() => {});
}

// ── Slice 8: Effects step ────────────────────────────────────────────────────
// Labels: "Suggest via AI" and "Approve".
// Moves are stored in move_timelines (separate from the package draft), so this step does NOT go
// through the editor command / undo-redo layer.  The "dirty" indicator in the step header tracks
// whether local edits differ from the last persisted timeline row.

/**
 * Build a params form from a move's paramsSchema (descriptor format) or legacy flat defaults.
 * Each descriptor key: { type: 'number'|'text'|'list'|'select', label, default, min?, max?, options? }
 * List params use a textarea (one item per line) so commas in values (Indian numbers etc.) are preserved.
 * Legacy flat defaults (scalar values) fall back to text inputs.
 */
function paramsForm(moveId, schema, current) {
  if (!schema || typeof schema !== 'object') return '';
  return Object.entries(schema).map(([key, def]) => {
    // Support both descriptor format { type, label, default } and legacy scalar fallback.
    const isDescriptor = def && typeof def === 'object' && 'type' in def;
    const descriptor = isDescriptor ? def : { type: 'text', label: key, default: def };
    const val = current?.[key] ?? descriptor.default;
    if (descriptor.type === 'select') {
      const opts = (descriptor.options ?? []).map((o) => html`<option value="${o}" ${val === o ? 'selected' : ''}>${o}</option>`);
      return html`<label class="ew-move-param">${descriptor.label ?? key}<select data-param-key="${key}" data-param-move="${moveId}">${opts}</select></label>`;
    }
    if (descriptor.type === 'number') {
      return html`<label class="ew-move-param">${descriptor.label ?? key}<input type="number" min="${descriptor.min ?? ''}" max="${descriptor.max ?? ''}" value="${val ?? ''}" data-param-key="${key}" data-param-move="${moveId}"></label>`;
    }
    if (descriptor.type === 'list') {
      // One item per line. Send the raw text; server splits on newlines only.
      const textVal = Array.isArray(val) ? val.join('\n') : (val ?? '');
      return html`<label class="ew-move-param">${descriptor.label ?? key}<textarea rows="3" placeholder="one item per line" data-param-key="${key}" data-param-move="${moveId}" data-param-list="true">${textVal}</textarea></label>`;
    }
    return html`<label class="ew-move-param">${descriptor.label ?? key}<input type="text" value="${val ?? ''}" data-param-key="${key}" data-param-move="${moveId}"></label>`;
  }).join('');
}

/** Render the list of moves with keep/drop toggle, anchor nudge, params form, and action buttons. */
function movesListMarkup(moves, moduleCache) {
  if (!moves.length) {
    return html`<p class="help ew-effects-empty">No moves yet. Click "Suggest via AI" or add one yourself.</p>`;
  }
  return moves.map((m, i) => {
    const mod = moduleCache?.[m.move];
    const kept = m.status !== 'drop';
    return html`<div class="ew-move-row ${kept ? 'keep' : 'drop'}" data-move-uid="${m.uid}">
      <div class="ew-move-header">
        <span class="ew-move-name">${m.move}</span>
        <span class="ew-move-phrase">"${m.anchor?.phrase ?? ''}"</span>
        <span class="ew-move-word">word ${m.anchor?.wordIdx ?? 0}</span>
        <button class="btn small" type="button" data-nudge="-1" data-uid="${m.uid}" title="Previous word">←</button>
        <button class="btn small" type="button" data-nudge="1" data-uid="${m.uid}" title="Next word">→</button>
        <button class="btn small ${kept ? 'primary' : ''}" type="button" data-toggle-keep data-uid="${m.uid}">${kept ? 'Keep ✓' : 'Remove'}</button>
      </div>
      ${(mod?.paramsSchema ?? mod?.defaults) ? html`<div class="ew-move-params">${raw(paramsForm(m.uid, mod.paramsSchema ?? mod.defaults, m.params))}</div>` : ''}
    </div>`;
  }).join('');
}

async function effectsStep(el, ctx) {
  const id = ctx.d.item.id;
  const ep = (action) => `/api/content/${encodeURIComponent(id)}/moves${action ? `/${action}` : ''}`;

  let timeline = null;
  let localMoves = [];
  let timelineTokens = null;  // RC2: tokens held separately so localMoves stays clean
  let busy = false;
  let errorMsg = '';
  let moduleCache = {};   // move.id → move module (for param defaults)
  let previewCleanup = null;
  let alive = true;
  ctx.current?.() === undefined || (alive = true);

  const isAlive = () => {
    try { return ctx.current ? ctx.current() : true; } catch { return false; }
  };

  async function loadTimeline() {
    timeline = await api('GET', ep(''));
    // RC2: keep styleTokens out of localMoves (injecting them causes dirty=true at load and
    // would persist them into save payloads). Store separately and pass to preview via getTokens.
    timelineTokens = timeline.styleTokens ?? null;
    localMoves = JSON.parse(JSON.stringify(timeline.moves ?? []));
    // Pre-load modules for param forms — fire and forget, form shows even without defaults.
    for (const m of localMoves) {
      if (!moduleCache[m.move]) {
        try {
          const mod = await import(`/moves/lib/${m.move}.js`);
          moduleCache[m.move] = mod.move;
        } catch { /* module not installed yet (Slice 7 pending) */ }
      }
    }
  }

  async function paint() {
    if (!isAlive()) return;
    const dirty = JSON.stringify(localMoves) !== JSON.stringify(timeline?.moves ?? []);
    remount(el, html`<div class="ew-step-card ew-effects">
      <h2>Effects<span class="ew-effects-dirty" ${dirty ? '' : 'hidden'}> · unsaved changes</span></h2>
      <p class="help">Each move anchors to a word. "Keep" = included in render, "Drop" = excluded.</p>
      ${errorMsg ? html`<div class="alert danger" role="alert">${errorMsg}</div>` : ''}
      <div class="ew-moves-list" ${busy ? 'aria-busy="true"' : ''}>
        ${raw(movesListMarkup(localMoves, moduleCache))}
      </div>
      <div class="ew-effects-actions">
        <button class="btn" type="button" data-effects-suggest ${busy ? 'disabled' : ''}>Suggest via AI</button>
        <button class="btn primary" type="button" data-effects-save ${busy || !dirty ? 'disabled' : ''}>Save</button>
        <button class="btn" type="button" data-effects-approve ${busy ? 'disabled' : ''}>Approve</button>
        <span class="ew-effects-status small muted">${timeline?.status === 'approved' ? 'Approved ✓' : timeline?.moves?.length ? 'Draft' : ''}</span>
      </div>
    </div>`);
    wireEffects(el);
    // Mount or refresh the preview overlay on the editor's video element.
    const video = el.closest('.ew')?.querySelector('.ew-preview video');
    if (video && !previewCleanup) {
      try {
        const { mountPreviewOverlay } = await import('/js/moves/preview.js');
        previewCleanup = mountPreviewOverlay(video, () => localMoves, () => timelineTokens);
      } catch { /* preview module not yet loaded */ }
    } else if (previewCleanup) {
      // Signal the overlay to refresh its move list within < 100 ms.
      previewCleanup?.refresh?.();
    }
  }

  function wireEffects(root) {
    // Keep/drop toggle.
    root.querySelectorAll('[data-toggle-keep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.uid;
        localMoves = localMoves.map((m) => m.uid === uid ? { ...m, status: m.status === 'drop' ? 'keep' : 'drop' } : m);
        paint();
      });
    });

    // Nudge word index (prev/next).
    root.querySelectorAll('[data-nudge]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.uid;
        const delta = Number(btn.dataset.nudge);
        localMoves = localMoves.map((m) => {
          if (m.uid !== uid) return m;
          const next = Math.max(0, (m.anchor?.wordIdx ?? 0) + delta);
          return { ...m, anchor: { ...m.anchor, wordIdx: next } };
        });
        paint();
      });
    });

    // Param change (number / text / list textarea / select): update localMoves, toggle dirty state and
    // refresh the preview overlay in place — never call paint() here, or typing loses focus on every keystroke.
    root.querySelectorAll('[data-param-key]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const uid = inp.dataset.paramMove;
        const key = inp.dataset.paramKey;
        // list textarea: split on newlines client-side so preview.js receives an array
        const rawVal = inp.dataset.paramList
          ? inp.value.split('\n').map((s) => s.trim()).filter(Boolean)
          : inp.type === 'number' ? Number(inp.value) : inp.value;
        localMoves = localMoves.map((m) => {
          if (m.uid !== uid) return m;
          return { ...m, params: { ...m.params, [key]: rawVal } };
        });
        const dirtyNow = JSON.stringify(localMoves) !== JSON.stringify(timeline?.moves ?? []);
        const dirtyEl = root.querySelector('.ew-effects-dirty');
        if (dirtyEl) dirtyEl.hidden = !dirtyNow;
        const saveBtn = root.querySelector('[data-effects-save]');
        if (saveBtn) saveBtn.disabled = busy || !dirtyNow;
        previewCleanup?.refresh?.();
      });
    });

    // Save.
    root.querySelector('[data-effects-save]')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      errorMsg = '';
      paint();
      try {
        const result = await api('POST', ep('save'), { versionId: ctx.d.version?.id, moves: localMoves });
        timeline = result;
        timelineTokens = result.styleTokens ?? timelineTokens;
        localMoves = JSON.parse(JSON.stringify(result.moves ?? []));
        toast('Effects saved to draft. Apply to include them in the render.');
      } catch (err) {
        errorMsg = err.message;
      } finally {
        busy = false;
        if (isAlive()) paint();
      }
    });

    // Suggest.
    root.querySelector('[data-effects-suggest]')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      errorMsg = '';
      paint();
      try {
        const result = await api('POST', ep('suggest'), { versionId: ctx.d.version?.id });
        if (result.suggestions?.length) {
          localMoves = result.suggestions;
          toast('Suggestions ready. Review them and click "Save".');
        } else {
          toast('No suggestions found for this script.');
        }
        // M7: wordWarning is set when times are synthetic (no render yet).
        // Show it so the user knows the positions are estimates.
        if (result.wordWarning) {
          errorMsg = result.wordWarning;
          paint();
        }
      } catch (err) {
        // 501 = director not installed yet; show a friendly note, not an error.
        if (err.status === 501) {
          errorMsg = 'Director module is not installed yet (Slice 7 coming later).';
        } else {
          errorMsg = err.message;
        }
      } finally {
        busy = false;
        if (isAlive()) paint();
      }
    });

    // Approve: save any unsaved local param/word edits first so server approval reflects what is shown.
    root.querySelector('[data-effects-approve]')?.addEventListener('click', async () => {
      if (busy) return;
      // The server stores only kept moves and refuses an empty list, so saving first would lose the moves for nothing.
      if (!localMoves.some((m) => m.status !== 'drop')) {
        errorMsg = 'Keep at least one move before approving. Nothing was saved.';
        paint();
        return;
      }
      busy = true;
      errorMsg = '';
      paint();
      try {
        if (JSON.stringify(localMoves) !== JSON.stringify(timeline?.moves ?? [])) {
          const saved = await api('POST', ep('save'), { versionId: ctx.d.version?.id, moves: localMoves });
          timeline = saved;
          timelineTokens = saved.styleTokens ?? timelineTokens;
          localMoves = JSON.parse(JSON.stringify(saved.moves ?? []));
        }
        const result = await api('POST', ep('approve'), { versionId: ctx.d.version?.id });
        timeline = result;
        toast('Effects approved. They will appear in the render after applying.');
      } catch (err) {
        errorMsg = err.message;
      } finally {
        busy = false;
        if (isAlive()) paint();
      }
    });
  }

  try {
    await loadTimeline();
    await paint();
  } catch (err) {
    if (isAlive()) mount(el, html`<div class="alert danger">Effects could not load: ${err.message}</div>`);
  }

  return () => {
    alive = false;
    previewCleanup?.cleanup?.();
  };
}

/** Mount one step into `panel`; resolves to its cleanup function. */
export async function mountStep(key, panel, ctx) {
  switch (key) {
    case 'cut': return cutStep(panel, ctx);
    case 'captions': return captionsStep(panel, ctx);
    case 'hook': return hookStep(panel, ctx);
    case 'sounds': return soundsStep(panel, ctx);
    case 'cover': return coverStep(panel, ctx);
    case 'export': return exportStep(panel, ctx);
    case 'effects': return effectsStep(panel, ctx);
    default: throw new Error(`Unknown editor step: ${key}`);
  }
}
