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
import { hookCheck } from './hook.js';

/**
 * The render's file list with today's privacy ticks: the list was saved when the video was
 * rendered, usually before you ticked its screenshots.
 */
export function withCurrentPrivacy(db, render) {
  const assets = parseJson(render.assets_json, []).map((a) => {
    const row = a.assetId ? db.get('SELECT privacy_checked FROM assets WHERE id = ?', a.assetId) : null;
    return row ? { ...a, privacy_checked: Boolean(row.privacy_checked) } : a;
  });
  return { ...render, assets_json: JSON.stringify(assets) };
}

/** After a privacy tick: run QC again for each video in review whose latest render shows that file. */
export function qcAfterPrivacyTick(db, assetId) {
  const renders = db.all(
    `SELECT c.id, r.id AS render_id, r.assets_json FROM content_items c JOIN renders r ON r.version_id = c.current_version_id
     WHERE c.state = 'review_required' AND r.status = 'succeeded'`
  );
  const using = renders.filter((r) => parseJson(r.assets_json, []).some((a) => a.assetId === assetId));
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
export const ownRecordedVoice = (render, pkg) => ['upload', 'camera', 'avatar'].includes(render.tts_provider) && !pkg.disclosures.aiTwin;

/**
 * Human-first checks: your own voice and face when Human-only is on (AI B-roll is allowed, as
 * long as it is labelled: the disclosure checks enforce that), writing that does not read like
 * generic AI output, a hook that talks to the viewer, and sourced numbers actually said.
 */
export function humanChecks({ db, settings, pkg, render, recorded }) {
  const out = [];
  if (settings.review?.humanOnly) {
    const ai = [];
    if (pkg.disclosures.aiTwin) {
      // You did record your face and voice; the twin is the AI part, so that is what is named.
      ai.push('your AI twin (cloned voice and AI lip movements; use the camera clip itself)');
    } else {
      if (!recorded) ai.push('a synthetic voice (record your own: Studio → Record voice)');
      if (pkg.presenter?.mode === 'avatar') ai.push('an AI avatar presenter (use your photo or camera clip)');
    }
    const broll = [pkg.disclosures.syntheticVideo ? 'AI clips' : null, pkg.disclosures.aiGeneratedVisuals ? 'AI images' : null].filter(Boolean);
    const label = 'Human-only: your own voice and face (AI B-roll only when labelled)';
    out.push(ai.length
      ? { id: 'human.only', group: 'Human', label, status: 'fail', detail: `This video uses ${ai.join('; ')}.`, fix: 'Replace them, or switch off Human-only in Setup → Review, phone & export (AI parts are then labelled on both platforms).' }
      : { id: 'human.only', group: 'Human', label, status: 'pass', detail: broll.length ? `Your own voice and face; ${broll.join(' and ')} as labelled B-roll.` : 'Your own voice; no AI avatar, AI images or AI clips.', fix: null });
  }
  const avoid = getBrandMemory(db).avoidList ?? [];
  const texts = [...pkg.scenes.map((s) => ['narration', s.narration]), ...pkg.hooks.map((h) => ['hook', h.text]), ['YouTube description', pkg.platforms.youtube.description], ['Instagram caption', pkg.platforms.instagram.caption], ['cover', pkg.cover.text]];
  const tells = aiTells(texts, avoid);
  out.push(tells.length
    ? { id: 'writing.human', group: 'Human', label: 'Sounds like a person, not like AI', status: 'warn', detail: tells.slice(0, 5).map((t) => `"${t.phrase}" (${t.where}) → ${t.instead}`).join('; '), fix: 'Say it the way you would to a friend (Edit), or speak it in your own words and let the captions follow you.' }
    : { id: 'writing.human', group: 'Human', label: 'Sounds like a person, not like AI', status: 'pass', detail: 'No stock AI phrasing found in the script, captions or descriptions.', fix: null });
  out.push(hookCheck(pkg));
  const timings = JSON.parse(render.timings_json ?? '{}');
  if (timings.missingFacts?.length) {
    out.push({ id: 'facts.spoken', group: 'Accuracy', label: 'Sourced numbers said correctly', status: 'warn', detail: timings.missingFacts.map((m) => `scene ${m.scene + 1}: ${m.numbers.join(', ')} not heard`).join('; '), fix: 'Re-record that point saying the number exactly as the source gives it.' });
  }
  return out;
}

export async function runQc({ db, settings, contentId, log = () => {}, recheck = true }) {
  const item = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('Nothing to check: no script yet');
  const render = latestRender(db, version.id);
  if (!render) throw conflict('Nothing to check: this version has not been rendered', 'Render first.');
  const pkg = version.package;
  const evidenceIds = pkg.sources.map((s) => s.evidenceId).filter(Boolean);
  if (recheck && evidenceIds.length) {
    const r = await recheckEvidence(db, evidenceIds);
    log(`source re-check: ${r.ok.length} ok, ${r.changed.length} changed, ${r.removed.length} removed, ${r.unverifiable.length} unverifiable`);
  }
  const evidence = evidenceByIds(db, evidenceIds);
  const checks = [...contentChecks(pkg, { settings, evidence }), ...(await renderChecks(withCurrentPrivacy(db, render), { settings }))];
  // A series name that promises a length ("30 Seconds", "Under a Minute") must be kept.
  const seriesName = pkg.topic.series;
  const promise = Number(seriesName.match(/(\d+)\s*sec/i)?.[1] ?? (/minute/i.test(seriesName) ? 60 : 0));
  if (promise) {
    const over = render.duration_s > promise + 1;
    checks.push({ id: 'series.length', group: 'Craft', label: 'Length keeps the series promise', status: over ? 'fail' : 'pass', detail: `${render.duration_s.toFixed(1)}s for "${seriesName}" (≤ ${promise}s).`, fix: over ? 'Tighten the script, speed up the voice, or rename the series.' : null });
  }
  const recorded = ownRecordedVoice(render, pkg);
  if (recorded === pkg.disclosures.syntheticVoice) {
    checks.push({ id: 'disclosure.voice_match', group: 'Platform', label: 'Voice disclosure matches the narration', status: 'warn', detail: recorded ? 'Narration is your own recording, but the descriptions say the voice is synthetic.' : 'Narration is synthetic, but the package does not disclose it.', fix: 'Edit the script (disclosures) so descriptions match the actual narration.' });
  }
  checks.push(...humanChecks({ db, settings, pkg, render, recorded }));
  const cost = db.get('SELECT ROUND(COALESCE(SUM(COALESCE(actual_usd, estimated_usd)), 0), 4) AS usd FROM cost_ledger WHERE content_id = ?', contentId).usd;
  checks.push({ id: 'cost.summary', group: 'Cost', label: 'Production cost so far', status: 'pass', detail: `$${Number(cost).toFixed(4)} (AI + paid voice; local voice and templates are free)`, fix: null });
  const result = summarise(checks);
  const id = newId('qc');
  db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, contentId, version.id, render.id, result, JSON.stringify(checks), nowIso());
  const counts = ['fail', 'warn', 'manual'].map((s) => `${checks.filter((c) => c.status === s).length} ${s}`).join(', ');
  if (['rendered', 'review_required'].includes(item.state)) {
    transition(db, contentId, 'review_required', { reason: `QC ${result}: ${counts}` });
  }
  log(`QC ${result} (${counts})`);
  return { qcId: id, result, counts };
}
