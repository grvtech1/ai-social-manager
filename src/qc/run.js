// QC stage: re-check time-sensitive sources, run all checks, store the report, move to review.
import { contentChecks, renderChecks, summarise } from './checks.js';
import { currentVersion, getItem, latestRender } from '../content/store.js';
import { transition } from '../content/states.js';
import { evidenceByIds, recheckEvidence } from '../research/evidence.js';
import { conflict } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { getBrandMemory } from '../core/settings.js';
import { aiTells } from './human-writing.js';
import { hookCheck, hookLengthCheck, hookTitleWordsCheck, hookOpenerStyleCheck, hookRehookCheck, openingValueCheck } from './hook.js';
import { firstFrameCheck } from './first-frame.js';
import { titleKeywordCheck } from './title.js';
import { repeatStoryCheck } from './repeat.js';
import { rhythmCheck, spokenCheck } from './spoken.js';
import { demoCheck } from './demo.js';
import { factPackCheck } from '../scripting/fact-script.js';
import { postFactsCheck } from './post-facts.js';
import { recordingChecks } from './recording-facts.js';
import { creatorReviewChecks } from './creator-review.js';
import { captionClearanceCheck } from './caption-clearance.js';
import { lookOf } from '../media/look.js';
import { LOOK_LABELS } from '../content/package-schema.js';
import { humanOnlyCheck, ownRecordedVoice, voiceDisclosureMismatch } from './human-policy.js';
import { criticChecks } from '../critic/index.js';
import { decisionsOf } from '../content/story-plan.js';
import { applyMutes, mutedChecks } from '../learning/rules.js';
import { recordDelivery, syncLedger } from '../learning/ledger.js';
import { narrationMatchesScriptCheck } from './narration.js';
import { afterRenderFiledSafe } from '../content/after-render.js';
import { usesAiClips } from '../content/line-facts.js';
import { stockCredit } from '../media/stock.js';
import { laneOf, mediaMetricChecks } from './media-metrics.js';
import { overWordsCheck } from './over-words.js';
import { effectsMissingCheck } from './effects-missing.js';
import { ownWordsOf, unheardCheck } from './own-words.js';
import { lookedAt } from './looked.js';
import { postedLengths } from './usual.js';
import { promisedSeconds } from '../../public/js/series-promise.js';

/**
 * The render's file list with today's privacy ticks: the list was saved when the video was
 * rendered, usually before you ticked its screenshots.
 */
export function withCurrentPrivacy(db, render) {
  const assets = parseJson(render.assets_json, []).map((a) => {
    const row = a.assetId ? db.get('SELECT privacy_checked, sha256, kind, meta_json FROM assets WHERE id = ?', a.assetId) : null;
    if (!row) return a;
    const current = { ...a, privacy_checked: lookedAt(db, row) };
    // A screen recording's clean copy now (its sha only, no labels): QC tells a render made before the latest scan.
    return row.kind === 'screen_recording' ? { ...current, screenCleanSha: parseJson(row.meta_json, {})?.screen?.clean?.sha ?? null } : current;
  });
  return { ...render, assets_json: JSON.stringify(assets) };
}

/** After a privacy tick: run QC again for each video in review whose latest render shows that file, under any id. */
export function qcAfterPrivacyTick(db, assetId) {
  const same = new Set([assetId, ...db.all('SELECT b.id FROM assets a JOIN assets b ON b.sha256 = a.sha256 WHERE a.id = ?', assetId).map((r) => r.id)]);
  const renders = db.all(
    `SELECT c.id, r.id AS render_id, r.assets_json FROM content_items c JOIN renders r ON r.version_id = c.current_version_id
     WHERE c.state = 'review_required' AND r.status = 'succeeded'`
  );
  const using = renders.filter((r) => parseJson(r.assets_json, []).some((a) => same.has(a.assetId)));
  const renderOf = new Map(using.map((r) => [r.id, r.render_id]));
  const items = [...renderOf.keys()];
  // One check per file and render: a double click does not queue it twice.
  for (const id of items) enqueue(db, { type: 'content.qc', payload: { contentId: id }, idempotencyKey: `qc:privacy:${assetId}:${renderOf.get(id)}`, maxAttempts: 2 });
  return items.length;
}

/**
 * True when the narration is your own recorded voice: an upload, your camera clip, or an avatar
 * clip speaking your recording. Your AI twin speaks a clone of your voice, which is synthetic.
 */
export { ownRecordedVoice };

/**
 * Human-first checks: your own voice and face when Human-only is on (AI B-roll is allowed, as
 * long as it is labelled: the disclosure checks enforce that), writing that does not read like
 * generic AI output, a hook that talks to the viewer, and sourced numbers actually said.
 */
export function humanChecks({ db, settings, pkg, render, recorded, own = null }) {
  const out = creatorReviewChecks(pkg, render);
  const policy = humanOnlyCheck(settings, pkg, render, recorded);
  if (policy) out.push(policy);
  const avoid = getBrandMemory(db).avoidList ?? [];
  // What he said in his own recording is his: only the words written for the post and the cover are looked at there.
  const spokenTexts = own ? [] : [...pkg.scenes.map((s) => ['narration', s.narration]), ...pkg.hooks.map((h) => ['hook', h.text])];
  const texts = [...spokenTexts, ['YouTube description', pkg.platforms.youtube.description], ['Instagram caption', pkg.platforms.instagram.caption], ['cover', pkg.cover.text]];
  const tells = aiTells(texts, avoid, { hinglish: pkg.language === 'hinglish' });
  out.push(tells.length
    ? { id: 'writing.human', group: 'Human', label: 'Script phrasing check', status: 'warn', detail: tells.slice(0, 5).map((t) => `"${t.phrase}" (${t.where}) → ${t.instead}`).join('; '), fix: 'Say it the way you would to a friend (Edit), or speak it in your own words and let the captions follow you.' }
    : { id: 'writing.human', group: 'Human', label: 'Script phrasing check', status: 'pass', detail: 'No configured generic phrases found. Listen to the final delivery to judge whether it sounds natural.', fix: null });
  out.push(hookCheck(pkg));
  const heard = own?.pkg ?? pkg; // of his own recording only what plays
  out.push(hookLengthCheck(pkg, { seconds: own?.firstSeconds ?? null, line: own?.said?.[0].text }));
  out.push(openingValueCheck(heard, { wordsPerSecond: own?.wordsPerSecond ?? settings.production.wordsPerSecond }));
  // Bundle 2: title word count, opener style, and re-hook window checks (warn only)
  out.push(hookTitleWordsCheck(pkg));
  out.push(hookOpenerStyleCheck(heard));
  const rehook = hookRehookCheck(heard, { said: own?.said ?? null });
  if (rehook) out.push(rehook);
  out.push(firstFrameCheck(pkg, settings));
  // Only where YouTube is one of his platforms (the title is cut there).
  if (settings.publishing.platforms.includes('youtube')) out.push(titleKeywordCheck(pkg));
  const spoken = spokenCheck(pkg);
  if (spoken) out.push(spoken);
  const rhythmed = rhythmCheck(pkg);
  if (rhythmed) out.push(rhythmed);
  const demo = demoCheck(pkg);
  if (demo) out.push(demo);
  // A news script states only its fact pack's confirmed facts, and no number the sources disagree on.
  const facts = factPackCheck(pkg);
  if (facts) out.push(facts);
  const timings = parseJson(render.timings_json, {}) ?? {};
  const clearance = captionClearanceCheck(timings);
  if (clearance) out.push(clearance);
  if (timings.missingFacts?.length) {
    out.push({ id: 'facts.spoken', group: 'Accuracy', label: 'Sourced numbers said correctly', status: 'warn', detail: timings.missingFacts.map((m) => `scene ${m.scene + 1}: ${m.numbers.join(', ')} not heard`).join('; '), fix: 'Re-record that point saying the number exactly as the source gives it.' });
  }
  // The call to action was not heard in his recording: the viewer is never asked.
  if (timings.ctaUnheard && Number.isInteger(timings.ctaUnheard.scene) && timings.ctaUnheard.scene >= 0 && timings.ctaUnheard.scene < pkg.scenes.length) {
    const n = timings.ctaUnheard.scene + 1;
    const line = String(pkg.scenes[timings.ctaUnheard.scene]?.narration ?? '').slice(0, 90);
    out.push({ id: 'cta.spoken', group: 'Craft', label: 'Call to action said', status: 'warn', detail: `Point ${n}, the call to action, was not heard in your recording: "${line}".`, fix: `Say it in the recording, or show it on screen: give point ${n} a closing-question card (Studio → AI Edit → point ${n}).` });
  }
  const look = lookCheck(pkg, timings);
  if (look) out.push(look);
  return out;
}

/**
 * The look he chose is in the video, or he is told: a clip that could not be measured stays as recorded, and depth
 * without its cut-out keeps the light polish alone (the render log says why). Null when it is as he chose.
 */
export function lookCheck(pkg, timings) {
  const chosen = lookOf(pkg);
  const made = !timings?.look ? 'original' : timings.look.depth ? 'depth' : 'polish';
  if (chosen === 'original' || made === chosen) return null;
  const why = typeof timings?.look?.depthSkipped === 'string' ? ` (${timings.look.depthSkipped.slice(0, 160)})` : '';
  const detail = made === 'original'
    ? `You chose ${LOOK_LABELS[chosen]}, but your clip could not be measured, so it stays as recorded.`
    : `You chose ${LOOK_LABELS[chosen]}, but your room could not be cut out${why}, so the video has the ${LOOK_LABELS[made]} alone.`;
  return { id: 'look.applied', group: 'Craft', label: 'Your look', status: 'warn', detail, fix: 'Render again (the render log says why), or choose another look (Studio → AI Edit → Look).' };
}

export async function runQc({ db, settings, contentId, log = () => {}, recheck = true }) {
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('Nothing to check: no script yet');
  const render = latestRender(db, version.id);
  if (!render) throw conflict('Nothing to check: this version has not been rendered', 'Render first.');
  // Safety net for every way a finished video gets here (an older import tool, a new route): a render longer than
  // a Facebook Reel with no cut queued gets it now. Idempotent (key fb:<renderId>); never stops QC.
  await afterRenderFiledSafe(db, render.id, { settings, log });
  const pkg = version.package;
  const evidenceIds = pkg.sources.map((s) => s.evidenceId).filter(Boolean);
  if (recheck && evidenceIds.length) {
    const r = await recheckEvidence(db, evidenceIds);
    log(`source re-check: ${r.ok.length} ok, ${r.changed.length} changed, ${r.removed.length} removed, ${r.unverifiable.length} unverifiable`);
  }
  const evidence = evidenceByIds(db, evidenceIds);
  const checks = [...contentChecks(pkg, { settings, evidence, lineAiVideo: usesAiClips(db, pkg), stockShown: stockCredit(db, pkg) !== null }), repeatStoryCheck(db, contentId, pkg), ...(await renderChecks(withCurrentPrivacy(db, render), { settings, pkg, ownLengths: postedLengths(db, contentId) }))];
  // The critic: the finished video itself, measured (sound, cuts, changes of picture, page cards, cover).
  // A clip joined line by line: its story is checked line by line against the script (and his decisions).
  const joined = pkg.presenter?.assetId ? parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId)?.meta_json, {})?.joinedFrom ?? null : null;
  const story = joined?.engine === 'lines' ? { scenes: pkg.scenes, joined, decisions: decisionsOf(pkg.takePlan, pkg.scenes) } : null;
  checks.push(...(await criticChecks({ render, timings: parseJson(render.timings_json, {}), story, log })));
  // A series name that promises a length ("30 Seconds", "Under a Minute") must be kept.
  const seriesName = pkg.topic.series;
  const promise = promisedSeconds(seriesName);
  if (promise) {
    const over = render.duration_s > promise + 1;
    checks.push({ id: 'series.length', group: 'Craft', label: 'Length keeps the series promise', status: over ? 'fail' : 'pass', detail: `${render.duration_s.toFixed(1)}s for "${seriesName}" (≤ ${promise}s).`, fix: over ? 'Tighten the script, speed up the voice, or rename the series.' : null });
  }
  const recorded = ownRecordedVoice(render, pkg);
  if (voiceDisclosureMismatch(render, pkg)) {
    checks.push({ id: 'disclosure.voice_match', group: 'Platform', label: 'Voice disclosure matches the narration', status: 'warn', detail: recorded ? 'Narration is your own recording, but the descriptions say the voice is synthetic.' : 'Narration is synthetic, but the package does not disclose it.', fix: 'Edit the script (disclosures) so descriptions match the actual narration.' });
  }
  checks.push(...humanChecks({ db, settings, pkg, render, recorded, own: ownWordsOf(pkg, joined) }));
  const unheard = unheardCheck(pkg);
  if (unheard) checks.push(unheard);
  const overWords = overWordsCheck({ db, settings, version, render });
  if (overWords) checks.push(overWords);
  const lostEffects = effectsMissingCheck(pkg, parseJson(render.timings_json, {}));
  if (lostEffects) checks.push(lostEffects);
  // Motion, changes, black frames, peak and first change, judged by the lane of the video. Hints only: never a fail.
  checks.push(...(await mediaMetricChecks({ render, lane: laneOf({ timings: parseJson(render.timings_json, {}), recorded }), log })));
  // Narration heard vs script: compares each selected take's Whisper transcript
  // with the unit's script text. Skipped silently for uploaded / imported voice.
  checks.push(narrationMatchesScriptCheck(db, version, render));
  // Numbers in the title, caption, cards and stamps that the video does not say (a warning only).
  checks.push(postFactsCheck(pkg, evidence, { brand: settings.brand }));
  const cost = db.get('SELECT ROUND(COALESCE(SUM(COALESCE(actual_usd, estimated_usd)), 0), 4) AS usd FROM cost_ledger WHERE content_id = ?', contentId).usd;
  checks.push({ id: 'cost.summary', group: 'Cost', label: 'Production cost so far', status: 'pass', detail: `$${Number(cost).toFixed(4)} (AI + paid voice; local voice and templates are free)`, fix: null });
  // His confirmed rules (src/learning/rules.js): a warning he always ticks is shown as noted. Never a protected
  // check, a fail or a manual one.
  const muted = mutedChecks(db);
  const listed = recordingChecks(db, contentId, pkg, checks);
  const finalChecks = muted.size ? applyMutes(listed, muted) : listed;
  const result = summarise(finalChecks);
  const id = newId('qc');
  const counts = ['fail', 'warn', 'manual'].map((s) => `${finalChecks.filter((c) => c.status === s).length} ${s}`).join(', ');
  // The checks took a while: the video as it is now decides. A report of an older version or video is not filed (the
  // newest report is the current one), and a video that was approved, planned or sent meanwhile stays where it is.
  const filed = db.tx(() => {
    const now = getItem(db, contentId);
    if (now.current_version_id !== version.id || latestRender(db, version.id)?.id !== render.id) return false;
    db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, contentId, version.id, render.id, result, JSON.stringify(finalChecks), nowIso());
    if (['rendered', 'review_required'].includes(now.state)) transition(db, contentId, 'review_required', { reason: `QC ${result}: ${counts}` });
    return true;
  });
  if (!filed) {
    log(`QC ${result} (${counts}) not used: a newer version or video was made while this one was checked`);
    return { stale: true };
  }
  // The ledger: one delivery row per checked render (what the critic found, which rules were applied), and his words
  // already in the app's tables brought in. Learning is never a reason for QC to fail.
  try {
    const critic = Object.fromEntries(finalChecks.filter((c) => c.group === 'Critic').map((c) => [c.id, c.status]));
    recordDelivery(db, { contentId, versionId: version.id, renderId: render.id, result, counts: Object.fromEntries(['fail', 'warn', 'manual'].map((s) => [s, finalChecks.filter((c) => c.status === s).length])), critic: { ...critic, muted: [...muted.values()] } });
    syncLedger(db);
  } catch (err) {
    log(`feedback ledger not updated (${String(err?.message ?? err).slice(0, 160)})`, null, 'warn');
  }
  log(`QC ${result} (${counts})`);
  return { qcId: id, result, counts };
}
