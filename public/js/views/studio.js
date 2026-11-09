import { api, act, html, raw, mount, remount, badge, fmtDate, ago, money, modal, toast, state, field, esc, keepTabInView, webUrl, edgeFade } from '../lib.js';
import { NEXT_BUTTON, NEXT_WHO, STUDIO_FILTERS, STUDIO, EXPERIMENT_SIDES, PATH_DESCS, createdByLabel } from '../strings.js';
import { canAnimatedPresenter, canEditVideo, canPublish, canTrialReel } from '../can-do.js';
import { describeStatus } from '../status.js';
import { icon } from '../icons.js';
import { openEditor, openAssetUpload } from './studio-editor.js';
import { openPresenter, openRecorder } from './presenter.js';
import { openTeleprompter } from './teleprompter.js';
import { mountAiEdit } from './studio-aiedit.js';
import { mountFullAiTab } from './studio-fullai.js'; // R3-PORT-4
import { qcPlayerHtml, wireQcPlayer } from './studio-qc-player.js';
import { openFeedback } from './feedback-box.js';
import { openAiClips } from './ai-clips.js';
import { nearbyVideos, SPACING_HOURS, zonedMs, publishButtonLabel, publishDoneText, nextFreeSlot, slotText, facebookBlock, approveReason, approveCardState, buildPublishRequest, staleSlotAction, slotPassedText } from '../publish-spacing.js'; // R4-W1
import { screenPanel } from './screen-panel.js';
import { openAiCompare, sceneAskField } from './ai-compare.js';
import { mountHookCheck } from './studio-hookcheck.js';
import { mountShotSheetButton } from './studio-shotsheet.js';
import { mountShots } from './studio-shots.js';
import { editorEntryCard, wireEditorEntry } from './studio-editor-entry.js';

const LOCKED_UI = new Set(['approved', 'scheduled', 'uploading', 'published']);
const FILTERS = STUDIO_FILTERS;

export async function render(el, [selectedId]) {
  let filter = '';
  let timer = null;
  // The list keeps where it was scrolled across refreshes; the first time it shows the chosen video.
  let listShown = false;
  if (selectedId) window.scrollTo({ top: 0 });

  async function drawList() {
    const items = await api('GET', `/api/content${filter ? `?state=${filter}` : ''}`);
    const listEl = el.querySelector('#content-list');
    if (!listEl) return;
    const scrolled = listEl.scrollTop;
    // c.aie_step is a server-side field that the content list API will add (Wave E server work):
    // 'transcribing' | 'choosing' | 'joining' when a takes job is queued/running for this video.
    mount(listEl, items.length ? html`${items.map((c) => html`<a class="list-item ${c.id === selectedId ? 'active' : ''}" href="#/studio/${c.id}" data-id="${c.id}" ${c.id === selectedId ? raw('aria-current="page"') : ''}><strong>${c.title}</strong><div class="row small">${badge(c.state)}${c.sample ? html`<span class="badge info">sample</span>` : ''}${c.aie_step ? html`<span class="badge info aie-progress">AI Edit: ${c.aie_step}</span>` : ''}<span class="muted">${ago(c.updated_at)}</span></div></a>`)}` : html`<div class="empty">Nothing here yet. Start from the <a href="#/calendar">Calendar</a> or <a href="#/research">Ideas</a>.</div>`);
    if (listShown) {
      listEl.scrollTop = scrolled;
      return;
    }
    listShown = true;
    const active = listEl.querySelector('.list-item.active');
    if (active && listEl.scrollHeight > listEl.clientHeight) listEl.scrollTop = Math.max(0, active.offsetTop - listEl.clientHeight / 3);
  }

  async function drawDetail() {
    const box = el.querySelector('#detail');
    if (!selectedId) {
      mount(box, html`<div class="empty">Choose a video on the left to see it here.</div>`);
      return;
    }
    // Fetch takes alongside the content so we can decide the default tab without a second round-trip.
    // The result is passed to drawTabs which hands it to mountAiEdit on the first show — avoids a
    // double fetch on load. On refresh (a job finishes) the tab re-fetches fresh data itself.
    const [d, jobs, prefetchedTakesOnce] = await Promise.all([api('GET', `/api/content/${selectedId}`), api('GET', `/api/content/${selectedId}/jobs`), api('GET', `/api/content/${selectedId}/takes`).catch(() => null)]);
    const { item, version, render: r, qc, urls } = d;
    const pkg = version?.package;
    // Advisory quality report — fetched after detail so we know pkg exists; never blocks.
    let qualityReport = null;
    let animatedRigConfigured = false;
    if (pkg) {
      [qualityReport] = await Promise.all([
        api('GET', `/api/content/${selectedId}/script-quality`).catch(() => null),
        pkg.presenter?.mode === 'animated'
          ? api('GET', '/api/presenter/animated/status').then((s) => { animatedRigConfigured = Boolean(s.configured); }).catch(() => {})
          : Promise.resolve(),
      ]);
    }
    const atScriptOrRecordStage = pkg && (
      item.state === 'scripted' ||
      ['record', 'render'].includes(d.next?.action)
    );
    const showQualityWarn = atScriptOrRecordStage && qualityReport?.warnings?.length > 0;
    // A video waiting for your recording is not "working" — it needs you.
    const busy = jobs.some((j) => ['queued', 'running'].includes(j.status));
    const canApprove = approveAllowed(d);
    const approved = ['approved', 'scheduled', 'published', 'failed'].includes(item.state) && item.approved_version_id && !d.reviewRequired;
    const mode = state.settings?.publishing.mode;
    const hasMedia = Boolean(urls?.video || urls?.scenes?.length);
    const [tone, label] = NEXT_WHO[d.next?.who] ?? ['done', 'Done'];
    // While the tab's content loads again (every few seconds while a job runs) the old content stays in
    // place, so the page keeps its height and never jumps back up.
    // (Only this video's own content: another video is always a new page, and its buttons act on it.)
    const redraw = box.dataset.item === item.id;
    const oldBody = redraw ? box.querySelector('#detail-body') : null;
    const kept = oldBody ? [...oldBody.childNodes] : [];
    // A box he is typing in keeps the cursor while its old copy waits (moving it out of the page blurs it).
    const typing = oldBody?.contains(document.activeElement) ? document.activeElement : null;
    const caret = typing ? [typing.selectionStart, typing.selectionEnd] : null;
    remount(box, html`
      <div class="card detail-head">
        <a class="back-link" href="#/studio">${icon('back')} All videos</a>
        <h2 class="detail-h">${item.title}</h2>
        <div class="row small detail-meta">${badge(item.state)}${version ? html`<span class="badge">v${version.version_no} · ${createdByLabel(version.created_by)}</span>` : ''}${item.sample ? html`<span class="badge info">${item.sample_label ?? 'Sample content'}</span>` : ''}<span class="muted">cost so far ${money(d.costs)}</span>${item.scheduled_at ? html`<span class="muted">· planned ${fmtDate(item.scheduled_at)} (${state.tz})</span>` : ''}${pkg && !urls?.video && r?.status !== 'failed' ? html`<span class="muted">· not rendered yet</span>` : ''}</div>
${d.next ? html`<div class="next-step ${tone}"><div><span class="next-label">${label}</span><p>${d.next.text}</p></div>${d.next.action ? html`<button class="btn-cta" data-next="${d.next.action}" type="button">${NEXT_BUTTON[d.next.action] ?? 'Continue'}</button>` : ''}</div>` : item.state_reason ? html`<p class="muted small">${item.state_reason}</p>` : ''}
        ${showQualityWarn ? html`<details class="quality-warn" data-open="quality"><summary class="quality-warn-summary">${STUDIO.qualityWarningLabel(qualityReport.warnings.length)}</summary><ul class="quality-warn-list">${qualityReport.warnings.map((w) => html`<li><span class="quality-warn-line">${w.line}</span><span class="quality-warn-arrow"> → </span><span class="quality-warn-fix">${w.fix}</span></li>`)}</ul></details>` : ''}
        ${d.privacyPending?.length ? html`<div class="alert warn small"><div><strong>${STUDIO.privacyCheckHeading}</strong> ${STUDIO.privacyCheckPrompt}${d.privacyPending.map((a) => html`<div class="screen-pending-item"><a href="${a.url}" target="_blank" rel="noopener">${a.name}</a><div data-sp="${a.id}"></div><button class="btn sm" data-priv="${a.id}" type="button">${STUDIO.privacyCheckedBtn}</button></div>`)}</div></div>` : ''}
        ${r?.status === 'failed' && !urls?.video ? html`<div class="alert danger"><span>Render failed: ${r.error}</span></div>` : ''}
        ${busy ? (() => { const ds = describeStatus(item, jobs, new Date()); return html`<div class="alert info"><span class="row"><span class="spin" aria-hidden="true"></span><span>${ds.line1}</span></span>${ds.line2 ? html`<span class="muted small">${ds.line2}</span>` : ''}</div>`; })() : ''}
        ${jobs.filter((j) => j.status === 'failed' || j.status === 'paused').slice(0, 2).map((j) => html`<div class="alert ${j.status === 'paused' ? 'warn' : 'danger'}"><span>${j.type} ${j.status}: ${j.last_error}</span><a class="btn sm" href="#/operations">Jobs</a></div>`)}
        ${pkg ? (() => {
          const editGuard = canEditVideo({ urls });
          const edHref = `#/editor/${encodeURIComponent(item.id)}`;
          const editBtn = editGuard.ok
            ? html`<a class="btn" href="${edHref}">${STUDIO.editVideoBtn}</a>`
            : html`<span class="can-do-wrap"><button class="btn" type="button" aria-disabled="true">${STUDIO.editVideoBtn}</button><span class="can-do-reason" role="note">${editGuard.reason} <button class="btn sm" type="button" data-next="render">${editGuard.fix}</button></span></span>`;
          return html`<div class="production-row row">
            ${editBtn}
            ${!LOCKED_UI.has(item.state) ? html`<button class="btn" type="button" data-act="aivoice">${STUDIO.aiVoiceBtn}</button>` : ''}
            ${!LOCKED_UI.has(item.state) ? html`<button class="btn" type="button" data-act="record">Record voice / camera</button>` : ''}
            ${approved && d.next?.action !== 'export' ? html`<button class="btn" type="button" data-act="export">Export package</button>` : ''}
            <div class="tools-more-wrap">
              <button class="btn" type="button" data-tools-more aria-haspopup="menu" aria-expanded="false" aria-label="${STUDIO.moreActionsLabel}">${STUDIO.toolsMoreBtn}</button>
              <div class="tools-more-dropdown" hidden role="menu" aria-label="${STUDIO.moreActionsLabel}">
                <button type="button" role="menuitem" data-act="upload">Add narration / media</button>
                ${!LOCKED_UI.has(item.state) ? html`<button type="button" role="menuitem" data-act="prompter">Teleprompter</button>` : ''}
                ${!LOCKED_UI.has(item.state) ? html`<button type="button" role="menuitem" data-act="presenter">Layout &amp; media</button>` : ''}
                <button type="button" role="menuitem" data-act="aiclips">AI clips (free)…</button>
                ${pkg?.presenter?.mode === 'animated' && !LOCKED_UI.has(item.state) ? (() => { const g = canAnimatedPresenter(item, { animatedRigConfigured }); return g.ok ? html`<button type="button" role="menuitem" data-act="animated-render">${STUDIO.animatedVideoBtn}</button>` : html`<span class="can-do-wrap"><button type="button" role="menuitem" data-act="animated-render" aria-disabled="true">${STUDIO.animatedVideoBtn}</button><span class="can-do-reason" role="note">${g.reason}</span></span>`; })() : ''}
                ${html`<button type="button" role="menuitem" data-act="regen">Regenerate…</button>`}
                ${!['uploading', 'published', 'cancelled'].includes(item.state) ? html`<button type="button" role="menuitem" data-act="compare" title="${STUDIO.compareTooltip}">AI compare…</button>` : ''}
                <button type="button" role="menuitem" data-act="image">AI image…</button>
                ${(item.language ?? 'en') === 'en' ? html`<button type="button" role="menuitem" data-act="variant">Hinglish version</button>` : ''}
                ${approved && mode !== 'export_only' && d.next?.action !== 'publish' ? (() => { const g = canPublish({ render: r, urls }); return g.ok ? html`<button type="button" role="menuitem" data-act="publish">Publish…</button>` : html`<span class="can-do-wrap"><button type="button" role="menuitem" data-act="publish" aria-disabled="true">Publish…</button><span class="can-do-reason" role="note">${g.reason}</span></span>`; })() : ''}
                ${approved && d.next?.action !== 'manual' ? html`<button type="button" role="menuitem" data-act="manual">Record manual post</button>` : ''}
                <button type="button" role="menuitem" data-act="reschedule">Reschedule</button>
                ${['review_required', 'rendered', 'scripted', 'approved', 'scheduled'].includes(item.state) ? html`<button type="button" role="menuitem" data-act="reject">Reject</button>` : ''}
                ${!['published', 'uploading', 'cancelled'].includes(item.state) ? html`<button type="button" role="menuitem" class="ghost" data-act="cancel">Cancel item</button>` : ''}
              </div>
            </div>
          </div>`;
        })() : ''}
      ${pkg ? html`
      <div class="review ${hasMedia ? '' : 'no-media'}">
        <div class="card review-main">
          <div class="tabs" id="detail-tabs" role="tablist" aria-label="About this video"></div>
          <div id="detail-body" role="tabpanel"></div>
        </div>
        ${hasMedia ? html`<aside class="card review-media" aria-label="The rendered video">
          ${urls.video ? html`<div class="phone"><video controls playsinline preload="metadata" src="${urls.video}" ${urls.cover ? raw(`poster="${esc(urls.cover)}"`) : ''}>${urls.vtt ? html`<track kind="captions" src="${urls.vtt}" srclang="en" label="Captions">` : ''}</video></div>
            <p class="media-meta">${r.duration_s?.toFixed(1)} s · ${r.tts_provider} · rendered ${fmtDate(r.finished_at)}${r.reused_from ? ' (reused)' : ''}</p>
            <div class="media-links">${[[urls.video, 'MP4'], [urls.fb, 'Facebook version'], [urls.srt, 'SRT'], [urls.vtt, 'VTT'], [urls.cover, 'Cover']].filter(([url]) => url).map(([url, name]) => html`<a href="${url}" download>${name}</a>`)}</div>
            ${urls.fb && urls.fbNeedsReview ? html`<div class="fb-review-row row"><a class="btn sm" href="${urls.fb}" target="_blank" rel="noopener" title="${STUDIO.fbCutViewTooltip}">${STUDIO.fbCutViewBtn}</a><button class="btn sm" data-act="fbversionok" type="button" title="${STUDIO.fbCutOkTooltip}">${STUDIO.fbCutOkBtn}</button></div>` : ''}
            <div class="row">${r.duration_s > 90 && !urls.fb ? html`<button class="btn sm" data-act="fbversion" type="button" title="${STUDIO.fbVersionTooltip}">${STUDIO.fbVersionBtn}</button>` : ''}<button class="btn sm" data-act="feedback" type="button" title="Your words about this video, kept in the app for learning (never sent to any AI)">Feedback</button></div>` : ''}
          ${urls.scenes?.length ? html`<h3>Scenes</h3><div class="scene-strip">${urls.scenes.map((u, i) => html`<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="Scene ${i + 1}" loading="lazy"></a>`)}</div>` : ''}
        </aside>` : ''}
      </div>` : html`<div class="empty">${busy ? 'The script is being drafted…' : 'No script yet. Use Prepare script to continue.'}</div>`}
    `);
    box.dataset.item = item.id;
    wireEditorEntry(box, item, () => box.dataset.item === item.id, { fresh: !redraw });
    if (kept.length) box.querySelector('#detail-body')?.append(...kept);
    if (typing?.isConnected) {
      typing.focus({ preventScroll: true });
      try {
        if (caret[0] !== null) typing.setSelectionRange(...caret);
      } catch {
        // a number field has no text cursor
      }
    }

    const actions = {
      fbversion: (b) => act(b, () => api('POST', `/api/content/${item.id}/fb-version`).then(() => {
        toast(STUDIO.fbVersionToast, 'ok');
        return refresh();
      })),
      fbversionok: (b) => act(b, () => api('POST', `/api/content/${item.id}/fb-version/ok`).then(() => {
        toast(STUDIO.fbCutOkToast, 'ok');
        return refresh();
      })),
      approve: () => openApprove(d),
      edit: () => openEditor(d, refresh),
      regen: () => openRegen(item, refresh),
      compare: (b) => act(b, () => openAiCompare({ task: 'script', contentId: item.id, onPicked: () => refresh() })),
      reject: () => openReject(item, refresh),
      feedback: () => openFeedback(item),
      reschedule: () => openReschedule(item, refresh),
      export: (b) => act(b, async () => {
        const x = await api('POST', `/api/content/${item.id}/export`);
        modal('Export ready', html`<p>Everything you need for a manual upload is in:</p><pre>${x.dir}</pre><p class="small">Contents: video.mp4, cover.png, captions.srt/.vtt, youtube/, instagram/, script.md, sources.md, checklist.md and manifest.json (status: <strong>EXPORTED — NOT PUBLISHED</strong>).</p><p class="small">After you upload, use “Record manual post” so analytics can follow it.</p>`.toString());
      }),
      publish: () => openPublish(item, refresh, { durationS: r?.duration_s ?? null, fbReady: Boolean(urls?.fb), fbNeedsReview: Boolean(urls?.fbNeedsReview) }), // R4-W1 Q3
      manual: () => openManual(item, refresh),
      upload: () => openAssetUpload(item, refresh),
      presenter: () => openPresenter(item, refresh),
      aiclips: () => openAiClips(item, refresh),
      'animated-render': (b) => act(b, async () => {
        const result = await api('POST', `/api/content/${item.id}/animated-render`, {});
        toast(`Animated render queued (job ${result.jobId})`, 'good');
        await refresh();
      }, 'Animated render queued'),
      aivoice: () => {
        box.querySelector('#detail-tabs [data-tab="fullai"]')?.click();
        box.querySelector('#detail-body')?.scrollIntoView({ behavior: 'smooth' });
      },
      record: () => openRecorder(item, pkg, refresh),
      prompter: () => openTeleprompter(pkg),
      image: () => openImageGen(item, refresh),
      variant: (b) => {
        if (confirm('Create a Hinglish version of this video? The AI drafts it from the same sources; you then record the narration (the built-in voices speak English only).')) {
          act(b, async () => {
            const r = await api('POST', `/api/content/${item.id}/variant`, { language: 'hinglish' });
            location.hash = `#/studio/${r.contentId}`;
          }, 'Hinglish draft queued');
        }
      },
      cancel: (b) => {
        if (confirm('Cancel this item? It will leave the pipeline.')) {
          act(b, () => api('POST', `/api/content/${item.id}/cancel`).then((r) => {
            // The app cannot take back a video a platform already has: say where to remove it by hand.
            const out = r?.alreadyOnPlatforms ?? [];
            if (out.length) toast(`Cancelled here, but it is already on ${out.map((p) => p.platform).join(', ')}: remove it there by hand if you do not want it up.`, 'bad');
            return refresh();
          }), 'Cancelled');
        }
      },
    };
    box.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = () => {
        if (b.getAttribute('aria-disabled') === 'true') return;
        actions[b.dataset.act]?.(b);
      };
    });
    // Tools-more (…) dropdown: toggle on button click, close on outside click
    const toolsMoreBtn = box.querySelector('[data-tools-more]');
    const toolsMoreDropdown = box.querySelector('.tools-more-dropdown');
    if (toolsMoreBtn && toolsMoreDropdown) {
      let toolsMoreController = null;
      toolsMoreBtn.onclick = () => {
        const open = !toolsMoreDropdown.hidden;
        toolsMoreDropdown.hidden = open;
        toolsMoreBtn.setAttribute('aria-expanded', String(!open));
        // closing via button: abort the outside-click listener so it doesn't leak
        if (open) { toolsMoreController?.abort(); return; }
        toolsMoreController?.abort();
        toolsMoreController = new AbortController();
        document.addEventListener('click', (e) => {
          if (!toolsMoreBtn.contains(e.target) && !toolsMoreDropdown.contains(e.target)) {
            toolsMoreDropdown.hidden = true;
            toolsMoreBtn.setAttribute('aria-expanded', 'false');
            toolsMoreController?.abort();
          }
        }, { signal: toolsMoreController.signal, capture: true });
      };
    }
    box.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', e => {
      const b = e.currentTarget;
      const action = b.dataset.next;
      if (action === 'numbers') { location.hash = '#/analytics'; return; }
      if (action === 'operations') { location.hash = '#/operations'; return; }
      if (action === 'setup') { location.hash = '#/setup'; return; }
      if (['connections', 'posts'].includes(action)) { location.hash = '#/publishing'; return; }
      if (['script', 'render', 'qc'].includes(action)) {
        return act(b, async () => { await api('POST', `/api/content/${item.id}/regenerate`, { stage: action }); await refresh(); }, 'Stage queued');
      }
      if (action === 'fix') { box.querySelector('#detail-tabs [data-tab="qc"]')?.click(); box.querySelector('#detail-body')?.scrollIntoView({ behavior: 'smooth' }); return; }
      // Open the AI Edit tab — the waits banner there has a button to scroll to the story section.
      if (action === 'aiedit_waiting') { box.querySelector('#detail-tabs [data-tab="aiedit"]')?.click(); return; }
      if (action === 'approve' && !canApprove) { toast('Run the latest quality checks first.', 'bad'); return; }
      actions[action]?.(b);
    }));
    // Privacy tick on the video itself; the checks then run again by themselves.
    box.querySelectorAll('[data-priv]').forEach((b) => {
      b.onclick = () => confirm('Confirm you looked at it and it shows no names, emails, tokens, browser tabs, notifications or other private information.') && act(b, async () => {
        await api('POST', `/api/assets/${b.dataset.priv}/privacy-checked`);
        await refresh();
      }, 'Marked as checked: the quality checks run again now');
    });
    // Screen panels: one per privacy-pending asset (next to "I checked it").
    box.querySelectorAll('[data-sp]').forEach((placeholder) => {
      screenPanel(placeholder, placeholder.dataset.sp, { onChange: refresh });
    });
    if (pkg) drawTabs(box, d, jobs, refresh, prefetchedTakesOnce);
    clearTimeout(timer);
    if (busy) timer = setTimeout(() => refresh().catch(() => {}), 5000);
  }

  function openApprove(d) {
    const needs = d.qc.checks.filter((c) => c.status === 'warn' || c.status === 'manual');
    // Failing checks split by whether they can be overridden (taste) or must be fixed (safety/rights/file).
    const overridable = d.qcOverridable ?? [];
    const failsCanOverride = d.qc.checks.filter((c) => c.status === 'fail' && overridable.includes(c.id));
    const failsMustFix = d.qc.checks.filter((c) => c.status === 'fail' && !overridable.includes(c.id));
    // Decisions that are the same for every video can be remembered so QC stops asking.
    const rememberable = { 'assets.voice': 'Accept this voice for future videos', 'disclosure.ai': 'Always accept the standard AI-voice disclosure' };
    const pastCount = (id) => (d.overrideCounts ?? {})[id] ?? 0;
    const close = modal(`Approve v${d.version.version_no}`, html`
      <p>Watch the complete final video with sound before approving. Your ticks record your review; automatic checks do not grade natural expressions or engagement. Approval is tied to this exact version (hash <code>${d.version.content_hash.slice(0, 12)}…</code>) and video file. Any later edit needs a new review.</p>
      ${d.urls?.video ? html`<div class="phone approval-preview"><video controls preload="metadata" src="${d.urls.video}"></video></div>` : ''}
      ${d.render?.cover_choice_json && d.urls?.cover
        ? html`<div class="approve-cover"><img src="${d.urls.cover}" alt="The cover you chose"><p class="small"><strong>Your cover is approved with the video.</strong> It goes to YouTube and Instagram as it is; changing it later holds publishing until you approve again.</p></div>`
        : html`<p class="small muted">No cover chosen (Editor → Cover): YouTube and Instagram show a frame of the video.</p>`}
      ${failsMustFix.length ? html`<div class="alert danger"><strong>${failsMustFix.length} check${failsMustFix.length === 1 ? '' : 's'} must be fixed — not overridable (privacy, rights, platform rule or broken file)</strong><ul>${failsMustFix.map((c) => html`<li>${c.label}: ${c.fix ?? c.detail}</li>`)}</ul></div>` : ''}
      ${failsCanOverride.length ? html`<p><strong>Publishing anyway — give a one-line reason for each flagged check:</strong></p><p class="small muted">These are your notes, stored with the approval, never sent to any AI.</p>${failsCanOverride.map((c) => { const n = pastCount(c.id); const pre = pendingOverrides.get(`${d.qc?.id}:${c.id}`) ?? ''; return html`<div class="override-summary-item"><strong>${c.label}</strong>${n > 0 ? html` <span class="override-past-count">You overrode this ${n} time${n === 1 ? '' : 's'} before</span>` : ''}<input type="text" data-override-id="${c.id}" maxlength="300" placeholder="One-line reason (required, 3–300 chars)" value="${pre}"></div>`; })}` : ''}
      ${needs.length ? html`<p><strong>Acknowledge each item:</strong></p>${needs.map((c) => html`<label class="check field"><input type="checkbox" data-ack="${c.id}"><span><strong>${c.label}</strong> ${badge(c.status)}<div class="small">${c.detail}</div>${c.fix ? html`<div class="help">${c.fix}</div>` : ''}</span></label>${rememberable[c.id] ? html`<label class="check field small indent"><input type="checkbox" data-remember="${c.id}"><span>${rememberable[c.id]} <span class="muted">(change later in Setup → Publishing)</span></span></label>` : ''}`)}` : html`<div class="alert good">All checks passed or overridden.</div>`}
      ${field({ label: 'Note (optional)', name: 'note', type: 'textarea' })}
      ${field({ label: 'Minutes you spent on this video (optional)', name: 'minutes', type: 'number', help: 'Recording, reviewing, fixing. Used for the time-per-video and cost-per-result numbers in Analytics.' })}
      <button class="btn primary" data-go type="button">Approve</button>
      <p class="small muted" data-why role="status"></p>`.toString(), {
      onMount: (body) => {
        const go = body.querySelector('[data-go]');
        const boxes = [...body.querySelectorAll('[data-ack]')];
        const overrideInputs = [...body.querySelectorAll('[data-override-id]')];
        const sync = () => {
          // R4-W1 Q4: failsMustFix are blocking; Approve stays disabled while anything is missing, and the line under it says what.
          const why = approveReason({ mustFix: failsMustFix.length, needReason: overrideInputs.filter((inp) => inp.value.trim().length < 3).length, unticked: boxes.filter((b) => !b.checked).length });
          go.disabled = Boolean(why);
          body.querySelector('[data-why]').textContent = why;
        };
        boxes.forEach((b) => b.addEventListener('change', sync));
        overrideInputs.forEach((inp) => inp.addEventListener('input', sync));
        sync();
        go.onclick = () => act(go, async () => {
          const remember = [...body.querySelectorAll('[data-remember]:checked')].map((b) => b.dataset.remember);
          const minutes = Number(body.querySelector('[name=minutes]').value);
          // Collect override reasons from the dialog inputs (data-override-id → camelCase overrideId).
          const overrides = overrideInputs.map((inp) => ({ id: inp.dataset.overrideId, reason: inp.value.trim() }));
          await api('POST', `/api/content/${d.item.id}/approve`, { versionId: d.version.id, acknowledged: boxes.map((b) => b.dataset.ack), overrides, note: body.querySelector('[name=note]').value || null, remember, ...(minutes > 0 ? { minutesSpent: minutes } : {}) });
          if (remember.length) window.dispatchEvent(new Event('app:settings-changed'));
          // Approval done — clear the pending override reasons for this item.
          for (const c of failsCanOverride) pendingOverrides.delete(`${d.qc?.id}:${c.id}`);
          close();
          await refresh();
        }, 'Approved');
      },
    });
  }

  async function refresh() {
    await Promise.all([drawList(), drawDetail()]);
  }

  // At most 900 px wide one thing at a time: the list, or the chosen video with a way back to it.
  mount(el, html`<div class="studio-page ${selectedId ? 'has-detail' : ''}">
    <div class="view-head"><div><h1>Videos</h1><p class="muted">Each approval locks to one version of the video.</p></div>
      <select id="state-filter" class="studio-filter" aria-label="Show videos that are"><option value="">All active</option>${FILTERS.map(([value, name]) => html`<option value="${value}">${name}</option>`)}</select></div>
    <div class="studio ${selectedId ? 'has-detail' : ''}"><nav class="list" id="content-list" aria-label="Your videos"></nav><div id="detail"></div></div>
  </div>`);
  el.querySelector('#state-filter').onchange = (e) => {
    filter = e.target.value;
    listShown = false;
    drawList();
  };
  await refresh();
  return { destroy: () => clearTimeout(timer) };
}

// The tab he was on, per item: the auto-refresh while a job runs redraws the detail without jumping back to QC.
const activeTab = new Map();
// Override reasons he typed in the QC tab, keyed by "contentId:checkId".
// Persisted across tab switches so reasons survive a tab change and come back.
// Reasons are private feedback — never sent to any AI or logged beyond the approval row.
// Reasons he typed, per QC report and check (`<qc id>:<check id>`): a QC that ran again starts clean.
const pendingOverrides = new Map();
// Each tab shown gets a new number per item, across redraws: the Cover tab loads its covers first, and a load
// started by an earlier redraw or tab never paints over a newer one.
const tabEpoch = new Map();
// Fix 3: one AbortController for the Aur outside-click listener. Aborted at the start of each drawTabs
// call so only ever one document-level handler is alive, even during fast auto-refresh cycles.
let aurClickController = null;

// Red checks he may override (d.qcOverridable) open the approve dialog, where each needs its reason; any other red
// check, or a report marked failed with no failing check in it, keeps it shut. Shared by the page header and the
// Checks tab's decision card (drawTabs has no access to render()'s locals).
function approveAllowed(d) {
  const { item, render: r, qc } = d;
  if (item?.state !== 'review_required' || !qc || qc.render_id !== r?.id) return false;
  const qcFails = qc.checks.filter((c) => c.status === 'fail');
  const overridable = new Set(d.qcOverridable ?? []);
  return qc.result !== 'fail' || (qcFails.length > 0 && qcFails.every((c) => overridable.has(c.id)));
}

function drawTabs(box, d, jobs, refresh, prefetchedTakes = null) {
  let preloadUsed = false; // the takes fetched with the page serve the first AI Edit paint only; later ones fetch fresh
  const body = box.querySelector('#detail-body');
  const pkg = d.version.package;
  const timings = d.render?.timings?.scenes ?? [];
  // A check as a row: its colour dot, what it checks, what it found and how to fix it.
  const qcRow = (c) => html`<div class="qc-item"><span class="dot ${c.status}" title="${c.status}"></span><div><strong>${c.label}</strong> <span class="muted small">${c.group}</span><div class="small">${c.detail}</div>${c.fix && c.status !== 'pass' ? html`<div class="help">Fix: ${c.fix}</div>` : ''}</div></div>`;
  // A failing check row — taste-based ones show "I like it — publish anyway" + a reason input;
  // safety/rights/platform checks show a must-fix note with no button.
  const qcFailRow = (c) => {
    const overridable = (d.qcOverridable ?? []).includes(c.id);
    const n = (d.overrideCounts ?? {})[c.id] ?? 0;
    return html`<div class="qc-item qc-override-row">
      <span class="dot fail" title="fail"></span>
      <div>
        <strong>${c.label}</strong> <span class="muted small">${c.group}</span>
        <div class="small">${c.detail}</div>
        ${c.fix ? html`<div class="help">Fix: ${c.fix}</div>` : ''}
        ${overridable
          ? html`<button class="btn-override-trigger" type="button" data-toggle-override="${c.id}">I like it — publish anyway</button>
              <div class="override-reason-panel" data-override-panel="${c.id}">
                <label for="override-inp-${c.id}">One-line reason (required, 3–300 chars):</label>
                ${n > 0 ? html`<span class="override-past-count">You overrode this ${n} time${n === 1 ? '' : 's'} before</span>` : ''}
                <input type="text" id="override-inp-${c.id}" data-override-id="${c.id}" maxlength="300" placeholder="e.g. Hook tested well in the last 3 videos">
              </div>`
          : html`<p class="qc-must-fix-note small">Must be fixed — not overridable (privacy, rights, platform rule or broken file).</p>`}
      </div>
    </div>`;
  };
  const views = {
    // C2 Slice 4: decision card first (always visible), all check items behind "See all checks"
    qc: () => {
      if (!d.qc) return html`<div class="empty">QC has not run on this version yet.</div>`;
      const needs = ['fail', 'warn', 'manual'].flatMap((s) => d.qc.checks.filter((c) => c.status === s));
      const passed = d.qc.checks.filter((c) => c.status === 'pass');
      const count = (s) => d.qc.checks.filter((c) => c.status === s).length;
      const failCount = count('fail');
      const warnCount = count('warn');
      const manualCount = count('manual');
      const totalChecks = d.qc.checks.length;
      return html`
      <div class="qc-decision">
        <div class="qc-head-row">${badge(d.qc.result)} <span class="muted small">${fmtDate(d.qc.created_at)}</span></div>
        ${failCount > 0 ? html`<p class="qc-summary-line text-bad">${failCount} issue${failCount === 1 ? '' : 's'} needs fixing before you can approve.</p>` : ''}
        ${warnCount > 0 ? html`<p class="qc-summary-line">${warnCount} warning${warnCount === 1 ? '' : 's'} — you can override each with a reason.</p>` : ''}
        ${manualCount > 0 ? html`<p class="qc-summary-line">${manualCount} manual check${manualCount === 1 ? '' : 's'} need your acknowledgement.</p>` : ''}
        ${!failCount && !warnCount && !manualCount ? html`<p class="qc-summary-line text-good">Every check passed.</p>` : ''}
        <div class="row qc-action-row">
          ${(() => { // R4-W1 Q4: "Approve" (it schedules nothing), gone once approved, and a grey one says why
            const a = approveCardState({ state: d.item.state, allowed: approveAllowed(d), mustFix: d.qc.checks.filter((c) => c.status === 'fail' && !(d.qcOverridable ?? []).includes(c.id)).length, qcFresh: d.qc.render_id === d.render?.id });
            if (a.hidden) return '';
            return a.reason
              ? html`<span class="can-do-wrap"><button class="btn primary" type="button" data-next="approve" aria-disabled="true" aria-describedby="approve-why">Approve</button><span class="can-do-reason" id="approve-why" role="note">${a.reason}</span></span>`
              : html`<button class="btn primary" type="button" data-next="approve">Approve</button>`;
          })()}
          ${['review_required', 'rendered', 'scripted', 'approved', 'scheduled'].includes(d.item.state) ? html`<button class="btn" type="button" data-act="reject">Reject — revise</button>` : ''}
        </div>
      </div>
      ${totalChecks > 0 ? html`<details class="qc-all-checks">
        <summary>See all checks (${totalChecks} total)</summary>
        ${needs.map((c) => c.status === 'fail' ? qcFailRow(c) : qcRow(c))}
        ${passed.length ? html`<details class="qc-passed" data-open="qc-passed"><summary>${passed.length} passed check${passed.length === 1 ? '' : 's'}</summary>${passed.map(qcRow)}</details>` : ''}
      </details>` : ''}`;
    },
    script: () => html`
      <div class="hookcheck-wrap"></div>
      <div class="shotsheet-btn-wrap"></div>
      <p><strong>Question:</strong> ${pkg.topic.question}<br><strong>Takeaway:</strong> ${pkg.topic.takeaway}<br><span class="muted small">Audience: ${pkg.topic.audience} · Series: ${pkg.topic.series} · ${pkg.generation.method}${pkg.generation.model ? ` (${pkg.generation.model})` : ''}</span></p>
      <h3>Hook options</h3>
      <ol>${pkg.hooks.map((h, i) => html`<li>${i === pkg.recommendedHook ? html`<strong>${h.text}</strong> <span class="badge good">recommended</span>` : h.text} <span class="badge">${h.angle}</span><div class="help">${h.rationale}</div></li>`)}</ol>
      <p class="small">Why: ${pkg.hookRationale}</p>
      ${pkg.experiment ? html`<p class="small"><span class="badge info">Experiment</span> ${STUDIO.experimentLabel(EXPERIMENT_SIDES, pkg.experiment.variant)}</p>` : ''}
      <h3>Points</h3>
      ${d.estimate ? html`<p class="small"><span class="badge ${d.estimate.fits ? 'good' : 'warn'}">${d.estimate.words} words ≈ ${d.estimate.seconds} s</span> · ${d.estimate.wordsPerSecond} words/s (${d.estimate.basis ?? 'approximate drafting pace'}) · target ${d.estimate.min}–${d.estimate.max} s. This is an estimate; check it while rehearsing.${d.estimate.advice ? html` <strong>${d.estimate.advice}</strong>` : ''}</p>` : ''}
      ${d.unfinished?.length ? html`<div class="alert warn small"><strong>${d.unfinished.length} line${d.unfinished.length > 1 ? 's' : ''} will sound unfinished when you say them.</strong> ${STUDIO.unfinishedGrammarHint}<ul>${d.unfinished.slice(0, 6).map((l) => html`<li>Scene ${l.scene}: "${l.sentence}" ${l.reason}</li>`)}</ul></div>` : ''}
      <div class="table-wrap"><table><thead><tr><th>#</th><th>Time</th><th>Role</th><th>Narration</th><th>On screen</th></tr></thead><tbody>
      ${pkg.scenes.map((s, i) => html`<tr><td>${i + 1}</td><td class="nowrap small">${timings[i] ? `${timings[i].start.toFixed(1)}–${timings[i].end.toFixed(1)}s` : `~${Math.round(s.narration.split(/\s+/).length / (d.estimate?.wordsPerSecond ?? state.settings?.production.wordsPerSecond ?? 2.5))}s est.`}</td><td>${s.role}</td><td>${s.narration}${s.claimIds.length ? html`<div class="help">claims: ${s.claimIds.join(', ')}</div>` : ''}${!['hook', 'cta'].includes(s.role) && s.visual.type !== 'media' && !['uploading', 'published'].includes(d.item.state) ? html`<div><button class="btn sm ghost" data-rewrite="${s.id}" type="button">Rewrite with AI…</button><button class="btn sm ghost" data-compare-scene="${s.id}" type="button" title="${STUDIO.sceneCompareTooltip}">${STUDIO.sceneCompareBtn}</button></div>` : ''}</td><td class="small"><span class="badge">${s.visual.type}</span> ${s.visual.headline ?? s.visual.heading ?? s.visual.value ?? s.visual.label ?? ''}</td></tr>`)}
      </tbody></table></div>
      ${pkg.demo.instructions.length ? html`<h3>Demonstration to record${pkg.demo.required ? ' (required)' : ''}</h3><ul>${pkg.demo.instructions.map((x) => html`<li>${x}</li>`)}</ul>` : ''}
      <p><strong>Cover:</strong> ${pkg.cover.text} · <strong>CTA:</strong> ${pkg.cta.text}</p>`,
    metadata: () => html`
      <h3>YouTube Shorts</h3>
      <p><strong>${pkg.platforms.youtube.title}</strong> <span class="muted small">${pkg.platforms.youtube.title.length}/100</span></p>
      <pre>${pkg.platforms.youtube.description}</pre>
      <p class="small">Tags: ${pkg.platforms.youtube.tags.join(', ')} · Altered/synthetic content: <strong>${pkg.platforms.youtube.containsSyntheticMedia ? 'Yes' : 'No'}</strong></p>
      <h3>Instagram Reels</h3>
      <pre>${pkg.platforms.instagram.caption}</pre>
      <p class="small">Hashtags (${pkg.platforms.instagram.hashtags.length}): ${pkg.platforms.instagram.hashtags.join(' ')} · AI label: <strong>${pkg.platforms.instagram.isAiGenerated ? 'On' : 'Off'}</strong></p>
      <h3>Disclosures</h3>
      <p class="small">Synthetic voice: ${pkg.disclosures.syntheticVoice ? 'yes' : 'no'} · AI images: ${pkg.disclosures.aiGeneratedVisuals ? 'yes' : 'no'} · Illustrative visuals: ${pkg.disclosures.illustrativeVisuals ? 'yes' : 'no'} · Sponsorship: ${pkg.disclosures.sponsorship ?? 'none'}</p>`,
    sources: () => html`
      <h3>Claims</h3>
      ${pkg.claims.length ? html`<table><thead><tr><th>ID</th><th>Claim</th><th>Type</th><th>Sources</th></tr></thead><tbody>${pkg.claims.map((c) => html`<tr><td>${c.id}</td><td>${c.text}</td><td>${badge(c.type === 'rumor' ? 'fail' : c.type === 'advice' ? '' : c.type === 'confirmed_fact' ? 'pass' : 'warn', c.type.replace(/_/g, ' '))}</td><td>${c.sourceIds.join(', ') || '—'}</td></tr>`)}</tbody></table>` : html`<p class="muted">No factual claims (advice only).</p>`}
      <h3>Sources</h3>
      ${pkg.sources.length ? html`<ul>${pkg.sources.map((s) => html`<li><strong>${s.id}</strong> ${s.publisher} — ${webUrl(s.url) ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title}</a>` : s.title}<div class="help">published ${s.publishedAt ? fmtDate(s.publishedAt, false) : 'not stated'} · retrieved ${s.retrievedAt ? fmtDate(s.retrievedAt) : '—'} · ${s.verifiedAt ? `confirmed ${fmtDate(s.verifiedAt, false)}` : 'needs a manual check'}${s.evidenceId ? ' · tracked evidence' : ''}</div>${sourceCheck((d.sourceChecks ?? []).find((c) => c.sourceId === s.id), d.item.state)}</li>`)}</ul>` : html`<p class="muted">None.</p>`}`,
    history: () => html`
      <h3>Versions</h3><table><tbody>${d.versions.map((v) => html`<tr><td>v${v.version_no}</td><td>${createdByLabel(v.created_by)}</td><td class="small">${v.change_note ?? ''}</td><td class="small nowrap">${fmtDate(v.created_at)}</td><td><code class="small">${v.content_hash.slice(0, 10)}</code></td></tr>`)}</tbody></table>
      <h3>Approvals</h3>${d.approvals.length ? html`<table><tbody>${d.approvals.map((a) => html`<tr><td>${badge(a.decision === 'approved' ? (a.revoked_at ? 'cancelled' : 'approved') : 'rejected', a.revoked_at ? `revoked (${a.revoked_reason})` : a.decision)}</td><td>${a.reviewer}</td><td class="small">${a.note ?? ''}</td><td class="small nowrap">${fmtDate(a.created_at)}</td></tr>`)}</tbody></table>` : html`<p class="muted small">None yet.</p>`}
      <h3>Posts</h3>${d.posts.length ? html`<table><tbody>${d.posts.map((p) => html`<tr><td>${p.platform}</td><td>${badge(p.state)}</td><td class="small">${webUrl(p.remote_url) ? html`<a href="${p.remote_url}" target="_blank" rel="noopener noreferrer">${p.remote_url}</a>` : p.remote_url ?? p.last_error ?? ''}${p.recovery_hint ? html`<div class="help">${p.recovery_hint}</div>` : ''}</td></tr>`)}</tbody></table>` : html`<p class="muted small">Not published.</p>`}
      <h3>Exports</h3>${d.exports.length ? html`<ul>${d.exports.map((x) => html`<li class="small"><code>${x.dir_path}</code> · ${fmtDate(x.created_at)}</li>`)}</ul>` : html`<p class="muted small">None.</p>`}
      <h3>State history</h3><table><tbody>${d.transitions.map((t) => html`<tr><td class="small nowrap">${fmtDate(t.at)}</td><td>${t.from_state ?? '—'} → <strong>${t.to_state}</strong></td><td class="small">${t.reason ?? ''}</td><td class="small muted">${t.actor}</td></tr>`)}</tbody></table>`,
    'dm-offer': () => dmOfferCard(d.item, d.dmOffer),
  };
  const tabsEl = box.querySelector('#detail-tabs');
  // The editing panels (Edit room, Formats & delivery, Cover, Hooks) live in the full-screen editor since 28 Oct
  // (#/editor/<id>, the Editor card above); the page keeps making, checking and publishing.
  // C7: fullai moved to position 5 (after script) so the 4 phone-visible tabs are the everyday ones.
  const MAX_VISIBLE = 4;
  // C2 Slice 1: Script first, Takes (aiedit) second, Checks third, Platforms fourth; overflow = fullai, Recordings (was Shots), Sources, History, DM setup
  const names = [['script', 'Script'], ['aiedit', STUDIO.tabAiEdit], ['qc', 'Checks'], ['metadata', 'Platforms'], ['fullai', STUDIO.tabFullAi], ['shots', 'Recordings'], ['sources', 'Sources'], ['history', 'History'], ['dm-offer', 'DM setup']];
  const visible = names.slice(0, MAX_VISIBLE);
  const overflow = names.slice(MAX_VISIBLE);
  // C1: render first 4 tabs + "Aur ▾" button for the overflow set.
  tabsEl.style.position = 'relative';
  tabsEl.innerHTML =
    visible.map(([k, l]) => `<button type="button" role="tab" id="detail-tab-${k}" aria-controls="detail-body" data-tab="${k}"${PATH_DESCS[k] ? ` title="${esc(PATH_DESCS[k])}"` : ''}>${esc(l)}${PATH_DESCS[k] ? `<small class="tab-path-desc" aria-hidden="true">${esc(PATH_DESCS[k])}</small>` : ''}</button>`).join('') +
    (overflow.length
      ? `<button type="button" class="aur-btn" aria-haspopup="menu" aria-expanded="false" data-aur-btn>${esc(STUDIO.moreTabsBtn)}</button>` +
        `<div class="aur-dropdown" hidden role="menu" aria-label="More tabs">` +
          overflow.map(([k, l]) => `<button type="button" role="menuitem" data-tab="${k}" data-aur-tab>${esc(l)}</button>`).join('') +
        `</div>`
      : '');
  edgeFade(tabsEl);
  let cleanupTab = null;
  const show = (k) => {
    // Clear any per-tab cleanup (e.g. the fullai polling interval) when switching tabs.
    cleanupTab?.();
    cleanupTab = null;
    const epoch = (tabEpoch.get(d.item.id) ?? 0) + 1;
    tabEpoch.set(d.item.id, epoch);
    const current = () => tabEpoch.get(d.item.id) === epoch;
    activeTab.set(d.item.id, k);
    tabsEl.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === k);
      b.setAttribute('aria-selected', String(b.dataset.tab === k));
    });
    body.setAttribute('aria-labelledby', `detail-tab-${k}`);
    // FU1: Aur button reflects which overflow tab is active (creator always sees where he is).
    const aurBtn = tabsEl.querySelector('[data-aur-btn]');
    if (aurBtn) {
      const overflowEntry = overflow.find(([key]) => key === k);
      if (overflowEntry) {
        aurBtn.textContent = STUDIO.moreTabsBtnActive(overflowEntry[1]);
        aurBtn.classList.add('active');
      } else {
        aurBtn.textContent = STUDIO.moreTabsBtn;
        aurBtn.classList.remove('active');
      }
    }
    keepTabInView(tabsEl);
    if (k === 'shots') {
      mount(body,html`<div class="empty">Loading saved shots…</div>`);
      mountShots(body,d,refresh,current).then((cleanup)=>{if(current())cleanupTab=cleanup;else cleanup?.();})
        .catch((err)=>{if(current())mount(body,html`<div class="alert danger">Shots could not load: ${err.message}</div>`);});
    } else if (k === 'aiedit') {
      const preload = preloadUsed ? null : prefetchedTakes;
      preloadUsed = true;
      mountAiEdit(body, d, refresh, current, preload)
        .catch((err) => { if (current()) mount(body, html`<div class="alert danger"><span>AI Edit could not be shown: ${err.message}</span></div>`); });
    } else if (k === 'fullai') {
      mount(body, html`<div class="empty">Loading Poori AI video…</div>`);
      cleanupTab = mountFullAiTab(body, d.item, refresh, current); // R3-PORT-4
    } else {
      remount(body, views[k]());
      if (k === 'script') {
        mountHookCheck(body.querySelector('.hookcheck-wrap'), d.item.id);
        mountShotSheetButton(body.querySelector('.shotsheet-btn-wrap'), d.item.id);
      }
      if (k === 'dm-offer') mountDmOfferForm(body, d.item.id, refresh);
      if (k === 'qc') {
        // Wire override toggle buttons: "I like it — publish anyway" reveals the reason panel.
        // Reasons persist in pendingOverrides across tab switches so he can fill them, check the
        // script, and come back — the reasons are still there when he opens the approve dialog.
        body.querySelectorAll('[data-toggle-override]').forEach((btn) => {
          const checkId = btn.dataset.toggleOverride;
          const panel = body.querySelector(`[data-override-panel="${checkId}"]`);
          const inp = body.querySelector(`[data-override-id="${checkId}"]`);
          if (!panel || !inp) return;
          // Restore any reason saved before this redraw.
          const saved = pendingOverrides.get(`${d.qc?.id}:${checkId}`);
          if (saved) { inp.value = saved; panel.classList.add('open'); }
          btn.addEventListener('click', () => { panel.classList.toggle('open'); if (panel.classList.contains('open')) inp.focus(); });
          inp.addEventListener('input', () => {
            const v = inp.value.trim();
            if (v) pendingOverrides.set(`${d.qc?.id}:${checkId}`, v);
            else pendingOverrides.delete(`${d.qc?.id}:${checkId}`);
          });
        });
        if (d.render?.timings) {
          // Place the seek-chip player in the media panel next to the video when QC tab is shown.
          const aside = box.closest('.review')?.querySelector('.review-media');
          const videoEl = aside?.querySelector('video');
          if (aside && videoEl) {
            const cutTimes = d.render.timings?.cutTimes ?? [];
            const playerDiv = aside.querySelector('.qc-player-wrap') ?? (() => {
              const div = document.createElement('div');
              div.className = 'qc-player-wrap';
              aside.appendChild(div);
              return div;
            })();
            mount(playerDiv, qcPlayerHtml(d.qc.checks, { cutTimes }));
            wireQcPlayer(playerDiv, videoEl);
          }
        }
      }
    }
  };
  // Fix 3: abort any previous drawTabs outside-click listener before registering a new one.
  aurClickController?.abort();
  aurClickController = new AbortController();
  // C1 + Fix 2: Aur dropdown keyboard + click wiring (ARIA menu-button pattern).
  const aurBtn = tabsEl.querySelector('[data-aur-btn]');
  const aurDropdown = tabsEl.querySelector('.aur-dropdown');
  const closeAur = () => {
    if (!aurDropdown) return;
    aurDropdown.hidden = true;
    aurBtn?.setAttribute('aria-expanded', 'false');
  };
  const openAur = () => {
    if (!aurDropdown) return;
    aurDropdown.hidden = false;
    aurBtn.setAttribute('aria-expanded', 'true');
    aurDropdown.querySelector('button[role="menuitem"]')?.focus();
  };
  if (aurBtn && aurDropdown) {
    aurBtn.onclick = (e) => {
      e.stopPropagation();
      if (!aurDropdown.hidden) { closeAur(); } else { openAur(); }
    };
    // Fix 2: ArrowDown on the Aur button opens the menu and focuses the first item.
    aurBtn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); openAur(); }
    });
    // Fix 2: Full ARIA menu-button keyboard navigation inside the dropdown.
    aurDropdown.addEventListener('keydown', (e) => {
      const items = [...aurDropdown.querySelectorAll('button[role="menuitem"]')];
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeAur(); aurBtn.focus(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); return; }
      if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); return; }
      if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); return; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.activeElement?.click(); return; }
      if (e.key === 'Tab') { closeAur(); /* no preventDefault — let focus move naturally */ }
    });
    // Fix 3: pass { signal } so the listener is auto-removed when aurClickController is aborted.
    document.addEventListener('click', (e) => {
      if (!tabsEl.isConnected || !tabsEl.contains(e.target)) closeAur();
    }, { signal: aurClickController.signal });
  }
  // Wire all tab buttons (both visible and overflow) plus close dropdown on selection.
  tabsEl.querySelectorAll('button[data-tab]').forEach((b) => {
    b.onclick = () => { show(b.dataset.tab); closeAur(); };
  });
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rewrite]');
    if (b) openRewrite(d, b.dataset.rewrite, refresh);
    // The same scene to both free AIs with his instruction (blind); his pick becomes the new version, as a rewrite.
    const m = e.target.closest('[data-compare-scene]');
    if (m) act(m, () => openAiCompare({ task: 'scene', contentId: d.item.id, target: m.dataset.compareScene, onPicked: () => refresh() }));
    const c = e.target.closest('[data-confirm-source]');
    if (c) {
      act(c, async () => {
        await api('POST', `/api/content/${d.item.id}/sources/${c.dataset.confirmSource}/confirm`);
        await refresh();
      }, 'Confirmed: the quality checks are running again');
    }
  });
  // Default tab: AI Edit when there is no QC yet, AI Edit did not run on the last render
  // (aiEdit.ran === false), or the plan is waiting for his decision on lines in no take.
  // His last explicit choice always wins (activeTab).
  const aiEditWaiting = !!(prefetchedTakes?.plan?.engine === 'lines' &&
    prefetchedTakes?.plan?.lines?.some((l) => l.status === 'missing' && !l.decision));
  const aiEditDefault = !d.qc || prefetchedTakes?.aiEdit?.ran === false || aiEditWaiting;
  // A tab remembered from before 28 Oct (Cover, Hooks, …) now lives in the editor: fall back to the default.
  const saved = activeTab.get(d.item.id);
  show(names.some(([k]) => k === saved) ? saved : (aiEditDefault ? 'aiedit' : 'qc'));
}

const TEXT_SAVED = { full: 'the whole page text is saved', cut: 'only the first part of the page text is saved', none: 'no page text is saved: open the link to check it' };

/** What the last re-check found for a source, and "Page still says this" when it flagged one he can clear. */
function sourceCheck(c, itemState) {
  if (!c?.evidenceId) return '';
  const flagged = c.status && c.status !== 'active';
  const canConfirm = c.confirmable && !['uploading', 'published'].includes(itemState);
  return html`<div class="help">${flagged ? html`${badge(c.status === 'retracted' ? 'fail' : 'warn', c.status)} ` : ''}${TEXT_SAVED[c.text] ?? ''} · ${c.checkedAt ? `re-checked ${ago(c.checkedAt)}` : 'not re-checked yet'}${c.note ? html`<br>${c.note}` : ''}</div>
    ${canConfirm ? html`<div class="row"><button class="btn sm" data-confirm-source="${c.sourceId}" type="button">Page still says this</button><span class="help">Open the link and read it first: this marks the source as holding and runs the quality checks again.</span></div>` : ''}`;
}

function openRewrite(d, sceneId, refresh) {
  const n = d.version.package.scenes.findIndex((s) => s.id === sceneId) + 1;
  const close = modal(`Rewrite scene ${n} with AI`, html`<p class="small">Only this scene changes (narration and on-screen visual); its sourced claims stay the same. A new version is created and re-rendered, then QC runs again. Needs an AI provider.</p>
    ${sceneAskField()}
    <button class="btn primary" data-go type="button">Rewrite</button>`.toString(), {
    onMount: (m) => {
      m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
        await api('POST', `/api/content/${d.item.id}/scenes/${sceneId}/regenerate`, { instructions: m.querySelector('[name=instructions]').value });
        close();
        await refresh();
      }, 'Rewriting in the background');
    },
  });
}

export async function openImageGen(item, refresh) {
  const c = await api('GET', '/api/images/config');
  const ready = c.priced && c.keyConfigured;
  const close = modal('Generate an AI image (optional, paid)', html`
    <p class="small">For illustrations only — never real people, real product screens or real events. The image is saved as an asset, labelled <strong>“AI-generated illustration”</strong> on screen, and the video is disclosed as containing AI images (Instagram AI label on). Model: <code>${c.model}</code>, ${c.size}, ${c.quality}.</p>
    ${ready ? html`<p class="small">Price per image: ${c.perImage} (counted against your budget).</p>` : html`<div class="alert info"><span>${!c.keyConfigured ? 'Add an OpenAI key in Setup → Secrets. ' : ''}${!c.priced ? 'Set image_generation.perImage in config/pricing.json so spending can be capped.' : ''}</span></div>`}
    ${field({ label: 'Describe the image', name: 'prompt', type: 'textarea', help: 'Subject, style and composition, e.g. "flat illustration of a student sorting puzzle pieces labelled with words, purple and teal".' })}
    <button class="btn primary" data-go type="button" ${ready ? '' : 'disabled'}>Generate</button>`.toString(), {
    onMount: (m) => {
      m.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
        e.target.textContent = 'Generating (up to a minute)…';
        await api('POST', '/api/images/generate', { prompt: m.querySelector('[name=prompt]').value, contentId: item.id });
        close();
        await refresh();
      }, 'Image added — insert it with Edit → "Insert a real media scene" (label: AI-generated illustration)');
    },
  });
}

// What starting a stage does to the video on screen. A new script or render replaces it as the current one (it stays
// in History); 18 Oct 2026 the box opened on Script, and a QC re-run became a new script that hid his imported video.
const REGEN_WARNING = Object.freeze({
  script: 'A new script is written and becomes this video\'s current version: the video you see now is replaced (it stays in History). An imported video cannot be made again from a new script. Continue?',
  render: 'The current script is rendered again and the new render replaces the video you see now (an imported video is replaced by the app\'s own render). Continue?',
});

function openRegen(item, refresh) {
  const close = modal('Regenerate a stage', html`
    ${field({ label: 'Stage', name: 'stage', type: 'select', value: 'qc', options: [{ value: 'qc', label: 'Re-run quality checks (re-checks sources; the video stays)' }, { value: 'render', label: 'Render again (same script; replaces the video)' }, { value: 'script', label: 'New script (new draft → render → QC; replaces the video)' }] })}
    ${field({ label: 'Instructions for the AI (script stage only)', name: 'instructions', type: 'textarea', help: 'e.g. "Make the hook a question" or "Use a student example". Ignored for template drafts.' })}
    <button class="btn primary" data-go type="button">Start</button>`.toString(), {
    onMount: (body) => {
      body.querySelector('[data-go]').onclick = (e) => {
        const stage = body.querySelector('[name=stage]').value;
        if (REGEN_WARNING[stage] && !confirm(REGEN_WARNING[stage])) return;
        act(e.target, async () => {
          await api('POST', `/api/content/${item.id}/regenerate`, { stage, instructions: body.querySelector('[name=instructions]').value || null });
          close();
          await refresh();
        }, 'Queued');
      };
    },
  });
}

function openReject(item, refresh) {
  const close = modal('Reject', html`${field({ label: 'Why? (kept for learning)', name: 'reason', type: 'textarea' })}<button class="btn danger" data-go type="button">Reject</button>`.toString(), {
    onMount: (body) => {
      body.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
        await api('POST', `/api/content/${item.id}/reject`, { reason: body.querySelector('[name=reason]').value });
        close();
        await refresh();
      }, 'Rejected');
    },
  });
}

function splitLocal(iso) {
  if (!iso) return { date: '', time: state.settings?.publishing.postTimes.youtube ?? '18:30' };
  const d = new Date(iso);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: state.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

function openReschedule(item, refresh) {
  const cur = splitLocal(item.scheduled_at);
  const close = modal('Reschedule', html`<p class="small">Time zone: ${state.tz}. Moves any scheduled posts too.</p><div class="grid g2">${field({ label: 'Date', name: 'date', type: 'date', value: cur.date })}${field({ label: 'Time', name: 'time', type: 'time', value: cur.time })}</div><button class="btn primary" data-go type="button">Save</button>`.toString(), {
    onMount: (body) => {
      body.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
        await api('POST', `/api/content/${item.id}/reschedule`, { date: body.querySelector('[name=date]').value, time: body.querySelector('[name=time]').value });
        close();
        await refresh();
      }, 'Rescheduled');
    },
  });
}

const PLATFORM_LABEL = Object.freeze({ youtube: 'YouTube Shorts', instagram: 'Instagram Reels', facebook: 'Facebook Reels (your Page)' });

/**
 * Where this video may go: its targets, plus the Facebook Page when it is made for Instagram (same video and caption).
 * Keep in step with publishablePlatforms() in src/content/next-step.js, which the server checks.
 */
function publishTargets(item) {
  const targets = item.targetPlatforms?.length ? item.targetPlatforms : ['youtube', 'instagram'];
  return targets.includes('instagram') && !targets.includes('facebook') ? [...targets, 'facebook'] : targets;
}

// R4-W1 Q3: exported only so test/publish-dialog-defaults-browser.test.js can open it without the whole video page.
// `media` = { durationS, fbReady, fbNeedsReview } of the rendered video (a Facebook video over 90 s is blocked in here).
export function openPublish(item, refresh, media = {}) {
  const enabled = state.settings.publishing.platforms;
  const platforms = publishTargets(item).filter((p) => enabled.includes(p));
  const fbBlock = facebookBlock(media);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const close = modal('Publish approved version', html`
    <details class="small"><summary>How publishing works</summary><p class="small">Uses the official APIs with the connected accounts. Before anything goes out the app checks again that your approval still holds, that the emergency stop is off and that the sources are still fresh. The computer must be on at the scheduled time.</p></details>
    ${platforms.map((p) => (p === 'facebook' && fbBlock.blocked
      ? html`<label class="check field"><input type="checkbox" name="pf" value="facebook" disabled aria-describedby="pub-fb-why"><span>${PLATFORM_LABEL.facebook}</span></label><div class="row small"><span class="can-do-reason" id="pub-fb-why" data-fb-why role="note">${fbBlock.reason}</span>${fbBlock.fix === 'make' ? html`<button class="btn sm" type="button" data-fb-fix>${STUDIO.fbVersionBtn}</button>` : ''}</div>`
      : html`<label class="check field"><input type="checkbox" name="pf" value="${p}" checked><span>${PLATFORM_LABEL[p] ?? p}</span></label>`))}
    <div class="small text-bad" data-err="pf" role="alert"></div>
    ${platforms.includes('instagram') ? html`<div data-trial-reel></div>` : ''}
    ${enabled.includes('facebook') ? '' : html`<p class="small muted">Facebook Page: turn it on in Setup → Publishing → Platforms to send this video there too.</p>`}
    <div role="radiogroup" aria-label="When to publish">
      <label class="check field"><input type="radio" name="when" value="slot" checked><span>Next free slot<div class="help" data-slot-text></div></span></label>
      <label class="check field"><input type="radio" name="when" value="now"><span>Now<div class="help">Uploads start at once.</div></span></label>
      <label class="check field"><input type="radio" name="when" value="pick"><span>Pick a time</span></label>
    </div>
    <div data-pick hidden>
      <div class="grid g2">${field({ label: 'Day', name: 'date', type: 'date', attrs: 'aria-describedby="pub-when-err"' })}${field({ label: `Time (${state.tz})`, name: 'time', type: 'time', attrs: 'aria-describedby="pub-when-err"' })}</div>
      <div class="small text-bad" id="pub-when-err" data-err="when" role="alert"></div>
    </div>
    <div data-spacing></div>
    <button class="btn primary" data-go type="button">Schedule</button>
    <div data-slot-status role="status" aria-live="polite"></div>`.toString(), {
    onMount: (body) => {
      // Trial Reel select: populated after we know whether the account is ineligible.
      const trialSlot = body.querySelector('[data-trial-reel]');
      if (trialSlot) {
        api('GET', '/api/accounts').then((acc) => {
          const ineligible = !canTrialReel(acc.instagram).ok;
          mount(trialSlot, ineligible
            ? html`${field({ label: 'Instagram: Reel type', name: 'igTrial', type: 'select', value: '', options: [{ value: '', label: 'Normal Reel (your followers and new people)' }], help: STUDIO.trialReelHelp })}`
            : html`${field({ label: 'Instagram: Reel or Trial Reel', name: 'igTrial', type: 'select', value: '', options: [
                { value: '', label: 'Normal Reel (your followers and new people)' },
                { value: 'SS_PERFORMANCE', label: 'Trial Reel: new people first, Instagram shows it to your followers if it does well' },
                { value: 'MANUAL', label: 'Trial Reel: new people first, you share it with your followers yourself (Instagram app)' },
              ], help: 'A Trial Reel tests a video with non-followers before your followers see it. If your account does not have Trial Reels yet, Instagram refuses it and the app says so.' })}`);
        }).catch(() => {
          // Non-fatal: render full options on network failure
          mount(trialSlot, html`${field({ label: 'Instagram: Reel or Trial Reel', name: 'igTrial', type: 'select', value: '', options: [
            { value: '', label: 'Normal Reel (your followers and new people)' },
            { value: 'SS_PERFORMANCE', label: 'Trial Reel: new people first, Instagram shows it to your followers if it does well' },
            { value: 'MANUAL', label: 'Trial Reel: new people first, you share it with your followers yourself (Instagram app)' },
          ], help: 'A Trial Reel tests a video with non-followers before your followers see it. If your account does not have Trial Reels yet, Instagram refuses it and the app says so.' })}`);
        });
      }
      // R4-W1 Q3: the choice (next free slot · now · pick a time) decides the time; the button names the result.
      // Before, an empty date with the "Publish now" tick off sent no date, which the server reads as "now" (see test/publish-dialog-logic.test.js).
      const q = (sel) => body.querySelector(sel);
      const choice = () => q('[name=when]:checked').value;
      const picked = () => ({ date: q('[name=date]').value, time: q('[name=time]').value });
      const pfChecked = () => [...body.querySelectorAll('[name=pf]:checked')].map((x) => x.value);
      let posts = [];
      let slot = null;
      let touched = false; // he typed his own day or time: the slot is not written over it
      const whenNow = () => (choice() === 'slot' ? slot : choice() === 'pick' ? picked() : null);
      // One video a day: the other videos posted or going out close to the chosen time (a nudge; he decides).
      const nudge = () => {
        // "Now", or no date picked yet: judged against now.
        const w = whenNow();
        const at = w?.date ? zonedMs(w.date, w.time, state.tz) : Date.now();
        const near = Number.isFinite(at) ? nearbyVideos(posts, { contentId: item.id, at }) : [];
        mount(q('[data-spacing]'), near.length
          ? html`<p class="alert warn small">Within ${SPACING_HOURS} h: "${near[0].title}" (${near[0].published ? 'posted' : 'scheduled'} ${fmtDate(near[0].at)}). One video a day works best — move this one later?</p>`
          : '');
      };
      const sync = () => {
        mount(q('[data-slot-status]'), ''); // R4-W1 review change (F2): the "that time has passed" line goes when anything changes
        for (const e of body.querySelectorAll('[data-err]')) e.textContent = '';
        for (const x of body.querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid');
        q('[data-pick]').hidden = choice() !== 'pick';
        const w = whenNow();
        q('[data-go]').textContent = publishButtonLabel({ choice: choice(), platformCount: pfChecked().length, whenText: w ? slotText(w, { tz: state.tz }) : '' });
        nudge();
      };
      const findSlot = (now = Date.now()) => nextFreeSlot(posts, { contentId: item.id, now, time: state.settings?.publishing.postTimes.youtube ?? '18:30', tz: state.tz, plannedAt: item.scheduled_at });
      const syncSlot = () => {
        slot = findSlot();
        const text = slotText(slot, { tz: state.tz });
        q('[data-slot-text]').textContent = slot.planned ? `Your planned time: ${text}` : cap(text);
        if (!slot.date && choice() === 'slot') q('[name=when][value=pick]').checked = true; // R4-W1 review fix (F3): no usable day was found: start from "Pick a time"
        if (!touched) { // "Pick a time" starts from the slot
          q('[name=date]').value = slot.date;
          q('[name=time]').value = slot.time;
        }
      };
      api('GET', '/api/posts').then((rows) => { posts = rows; syncSlot(); sync(); }).catch(() => {});
      for (const x of body.querySelectorAll('[name=date], [name=time]')) {
        x.addEventListener('input', () => { touched = true; sync(); });
        x.addEventListener('change', () => { touched = true; sync(); });
      }
      for (const x of body.querySelectorAll('[name=when], [name=pf]')) x.addEventListener('change', sync);
      syncSlot();
      sync();
      // A message beside the field that needs fixing, announced (role="alert"), with the focus moved to that field.
      const refuse = (key, message, target) => {
        q(`[data-err="${key}"]`).textContent = message;
        target.setAttribute('aria-invalid', 'true');
        target.focus();
      };
      q('[data-fb-fix]')?.addEventListener('click', (e) => act(e.target, async () => {
        await api('POST', `/api/content/${item.id}/fb-version`);
        close();
        await refresh();
      }, STUDIO.fbVersionToast));
      q('[data-go]').onclick = (e) => {
        const now = Date.now();
        const stale = staleSlotAction({ choice: choice(), slot, fresh: findSlot(now), tz: state.tz, now });
        // R4-W1 review change (F2): the slot he was shown has passed (the dialog stayed open). Never publish at a time he has not seen:
        // show the new time on the button and the slot line, say so in a status line, put the focus on the button and send NOTHING.
        if (stale === 'refresh') {
          syncSlot();
          sync();
          mount(q('[data-slot-status]'), html`<p class="alert warn small">${slotPassedText(slotText(slot, { tz: state.tz }))}</p>`);
          return q('[data-go]').focus();
        }
        // No fresh slot either (F2, F3): switch to "Pick a time" so the error below is in view (it sits in the Pick-a-time part, hidden otherwise).
        if (stale === 'pick') { q('[name=when][value=pick]').checked = true; sync(); }
        const pf = pfChecked();
        const req = buildPublishRequest({ choice: choice(), slot, picked: picked(), platforms: pf, trial: pf.includes('instagram') ? q('[name=igTrial]')?.value || null : null, tz: state.tz, now });
        if (req.error) return refuse(req.field === 'pf' ? 'pf' : 'when', req.error, req.field === 'pf' ? (q('[name=pf]:not(:disabled)') ?? q('[name=when]:checked')) : q(req.field === 'time' ? '[name=time]' : '[name=date]'));
        return act(e.target, async () => {
          await api('POST', `/api/content/${item.id}/publish`, req.body);
          close();
          await refresh();
        }, publishDoneText(choice() === 'now'));
      };
    },
  });
}

export function openManual(item, refresh) {
  const targets = publishTargets(item);
  const close = modal('Record a manual post', html`<p class="small">For the exact approved video you uploaded from the export. YouTube visibility is verified only when the Data API confirms it; an embed alone does not establish public status. Instagram and Facebook links are recorded from your attestation.</p>${field({ label: 'Platform', name: 'platform', type: 'select', options: targets.map(value => ({ value, label: { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook (Reel link)' }[value] ?? value })) })}${field({ label: 'Post URL', name: 'url', type: 'url' })}<button class="btn primary" data-go type="button">Save</button>`.toString(), {
    onMount: (body) => {
      body.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
        const post = await api('POST', `/api/content/${item.id}/manual-post`, { platform: body.querySelector('[name=platform]').value, url: body.querySelector('[name=url]').value });
        close();
        const v = post.verification?.status;
        toast(v === 'public' ? `Recorded: public on YouTube${post.verification.title ? ` ("${post.verification.title}")` : ''}. Confirm it is your intended upload; check-ins are in Analytics.` : `Recorded. ${post.recovery_hint ?? 'Check-ins are in Analytics → Numbers due.'}`, ['not_public', 'unavailable'].includes(v) ? 'bad' : '');
        await refresh();
      });
    },
  });
}

// --- Comment → DM offer card (Studio tab) ---

/** Wire up the DM offer form after the card HTML is mounted. */
function mountDmOfferForm(body, itemId, refresh) {
  const form = body.querySelector('#dm-offer-form');
  if (!form) return;
  form.onsubmit = (e) => {
    e.preventDefault();
    const btn = form.querySelector('#dm-offer-save');
    const link = form.querySelector('[name=link]').value.trim();
    const message = form.querySelector('[name=message]').value.trim() || null;
    act(btn, async () => {
      await api('PUT', `/api/content/${itemId}/dm-offer`, { link, ...(message ? { message } : {}) });
      await refresh();
    }, 'Offer saved');
  };
}

/**
 * Render the DM offer card for the Studio → Comment → DM offer tab.
 * Shows the current offer link and message; lets the user save a new offer.
 * All changes go through PUT /api/content/:id/dm-offer.
 */
function dmOfferCard(item, dmOffer) {
  const rule = dmOffer?.rule;
  const offerLink = rule?.offer_link ?? '';
  const ruleEnabled = rule?.enabled === 1;
  const autoEnabledAt = rule?.auto_enabled_at;

  return html`
    <div class="dm-offer-card">
      <p class="small muted">Comment → DM offer: paste the link you want to send (a bio link, a product page, a lead-magnet). The DM rule for this video is created or updated automatically. Switch "auto-enable on publish" on in Setup → Advanced to have it start working the moment the Reel goes live.</p>
      ${rule ? html`<div class="alert ${ruleEnabled ? 'good' : 'info'} small"><span>${ruleEnabled ? 'Rule is ON — DMs are going out' : 'Rule is OFF'}${autoEnabledAt ? html` <span class="muted">(auto-enabled ${fmtDate(autoEnabledAt)})</span>` : ''}</span></div>` : html`<div class="alert info small"><span>No rule yet for this video.</span></div>`}
      ${rule?.offer_link ? html`<p class="small"><strong>Current offer link:</strong> <a href="${rule.offer_link}" target="_blank" rel="noopener noreferrer">${rule.offer_link}</a></p>` : ''}
      ${rule?.message ? html`<details class="small"><summary>Current message</summary><pre class="dm-offer-msg">${rule.message}</pre></details>` : ''}
      <form class="dm-offer-form" id="dm-offer-form" data-id="${item.id}">
        <label class="field"><span>Offer link (https://…)</span><input name="link" type="url" value="${offerLink}" placeholder="https://example.com/offer" required></label>
        <label class="field"><span>Custom message (leave empty to use the default template from Setup)</span><textarea name="message" rows="4" placeholder="Leave empty to use the default (Setup → Advanced → Comment → DM)"></textarea></label>
        <div class="row"><button class="btn primary" type="submit" id="dm-offer-save">Save offer</button><a class="btn sm ghost" href="#/community" title="${STUDIO.dmRulesLinkTitle}">${STUDIO.dmRulesLink}</a></div>
      </form>
    </div>`;
}

export { toast };
