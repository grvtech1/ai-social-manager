// Export a complete, ready-to-upload package for an approved version. An export is never
// reported as a publication.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { activeApproval, getItem, getVersion, latestQc, verifyIntegrity } from '../content/store.js';
import { qcCleared } from '../qc/override.js';
import { conflict } from '../core/errors.js';
import { formatLocal, localDate, newId, nowIso, parseJson, slugify } from '../core/util.js';
import { writeCarousel } from '../media/carousel.js';
import { targetPlatforms } from '../content/next-step.js';
import { chosenCoverSha } from '../media/cover-choice.js';
import { verifyRenderReceipt } from '../content/timing-receipt.js';
import { isRecordingOrigin } from '../content/recording-origin.js';

/**
 * Slice 1A B2: the time of each package scene for the script, verified at export: a timing receipt that does not verify against the
 * file's hash gives no times at all (receipt 'failed'). Rows name their scene by id (explicit); legacy rows without ids by position only
 * when the counts agree. -> { times: [{ start, end } | null per package scene], receipt: 'verified' | 'failed' | 'none' }
 */
const span = (r) => (r ? { start: r.start, end: r.end } : null);

export function scriptTimes(pkg, timings, videoSha256) {
  const none = pkg.scenes.map(() => null);
  const check = verifyRenderReceipt(timings, videoSha256);
  if (!check.ok) return { times: none, receipt: 'failed' };
  const receipt = check.receipt ? 'verified' : 'none';
  // A native 3D render: the printed times come from the HASHED engine timeline through the id table, so "verified" covers what is
  // printed (timings.scenes is not part of its receipt); a position table or no table prints none (not the render's scene times).
  if (check.receipt && timings.engineTimeline) {
    const bySegment = new Map(timings.engineTimeline.scenes.map((s) => [s.segmentId, s]));
    const rowsById = timings.sceneMap?.by === 'id' ? timings.sceneMap.rows : [];
    return { times: pkg.scenes.map((s) => span(bySegment.get(rowsById.find((r) => r.sceneId === s.id)?.segmentId))), receipt };
  }
  const rows = (timings?.scenes ?? []).filter((r) => Number.isFinite(r?.start) && Number.isFinite(r?.end));
  if (rows.some((r) => Object.hasOwn(r, 'sceneId'))) return { times: pkg.scenes.map((s) => span(rows.find((r) => r.sceneId === s.id))), receipt };
  return { times: rows.length === pkg.scenes.length ? rows.map(span) : none, receipt };
}

/** The hook lines of the exported script: every option with its angle, or for a recording-first video his opening line once. */
export function hookLines(pkg) {
  if (isRecordingOrigin(pkg)) return [`**→** ${pkg.hooks[0]?.text ?? ''} — _first sentence of your recording_`];
  return pkg.hooks.map((h, i) => `${i === pkg.recommendedHook ? '**→**' : '-'} ${h.angleDropped ? '' : `(${h.angle}) `}${h.text} — _${h.rationale}_`);
}

function scriptMarkdown(pkg, timings, videoSha256) {
  const lines = [`# ${pkg.topic.title}`, '', `Series: ${pkg.topic.series} · Pillar: ${pkg.topic.pillar} · Audience: ${pkg.topic.audience}`, '', `**Audience question:** ${pkg.topic.question}`, `**Takeaway:** ${pkg.topic.takeaway}`, '', '## Hook options'];
  lines.push(...hookLines(pkg));
  lines.push('', `Recommended: #${pkg.recommendedHook + 1} — ${pkg.hookRationale}`, '', '## Storyboard and narration', '', '| # | Time | Role | Narration | On screen |', '|---|---|---|---|---|');
  const { times } = scriptTimes(pkg, timings, videoSha256);
  pkg.scenes.forEach((s, i) => {
    const t = times[i];
    const time = t ? `${t.start.toFixed(1)}–${t.end.toFixed(1)}s` : '—';
    const onScreen = s.visual.headline ?? s.visual.heading ?? s.visual.value ?? s.visual.label ?? '';
    lines.push(`| ${i + 1} | ${time} | ${s.role} | ${s.narration.replace(/\|/g, '/')} | ${s.visual.type}: ${String(onScreen).replace(/\|/g, '/')} |`);
  });
  if (pkg.demo.required || pkg.demo.instructions.length) {
    lines.push('', '## Demonstration to record', ...pkg.demo.instructions.map((d) => `- ${d}`));
  }
  lines.push('', `## Cover`, `Text: "${pkg.cover.text}" — suggested opening frame: scene 1 (title card).`, '', `## Call to action`, pkg.cta.text);
  return lines.join('\n');
}

function sourcesMarkdown(pkg, evidence) {
  const lines = ['# Sources and claims', '', '| Claim | Type | Sources |', '|---|---|---|'];
  for (const c of pkg.claims) lines.push(`| ${c.text.replace(/\|/g, '/')} | ${c.type} | ${c.sourceIds.join(', ') || '—'} |`);
  lines.push('', '## Sources');
  for (const s of pkg.sources) {
    const ev = evidence.find((e) => e.id === s.evidenceId);
    lines.push(`- **${s.id}** ${s.publisher} — ${s.title}`, `  - ${s.url}`, `  - published: ${s.publishedAt ?? 'not stated'} · retrieved: ${s.retrievedAt ?? '—'} · confirmed on page: ${s.verifiedAt ?? 'needs manual check'}${ev ? ` · last re-check: ${ev.last_checked_at ?? 'never'} (${ev.status})` : ''}`);
  }
  if (!pkg.sources.length) lines.push('No sources: this video makes recommendations only.');
  return lines.join('\n');
}

function checklistMarkdown(pkg, approval, settings, scheduledAt, targets) {
  const yt = pkg.platforms.youtube;
  const ig = pkg.platforms.instagram;
  const tz = settings.publishing.timezone;
  const youtube = targets.includes('youtube');
  const instagram = targets.includes('instagram');
  const facebook = targets.includes('facebook');
  return [
    '# Manual upload checklist',
    '',
    `Approved version hash: \`${approval.content_hash.slice(0, 16)}…\` · video sha256: \`${approval.video_sha256.slice(0, 16)}…\``,
    `Selected destinations: ${targets.join(', ')}. Use the matching platform instructions below.`,
    scheduledAt ? `Planned time: ${formatLocal(scheduledAt, tz)} (${tz})` : `Suggested times (${tz}): ${targets.map(p => `${p} ${settings.publishing.postTimes[p]}`).join(', ')}`,
    '',
    ...(youtube ? [
    '## YouTube Shorts (YouTube Studio → Create → Upload)',
    '- [ ] Upload `video.mp4` (vertical, under 3 minutes → classified as a Short).',
    '- [ ] Title: `youtube/title.txt`; description: `youtube/description.txt`; tags: `youtube/tags.txt`.',
    `- [ ] Audience: ${settings.publishing.youtube.selfDeclaredMadeForKids ? 'Made for kids' : 'Not made for kids'}.`,
    `- [ ] Altered or synthetic content: **${yt.containsSyntheticMedia ? 'Yes' : 'No'}** (Yes only for realistic depictions of real people, places or events).`,
    '- [ ] Subtitles: upload `captions.srt` (optional; captions are already burned in).',
    ] : []),
    '',
    ...(instagram ? [
    '## Instagram Reels (app → + → Reel)',
    '- [ ] Upload `video.mp4`; choose the first frame or `cover.png` as the cover.',
    '- [ ] Caption: paste `instagram/caption.txt`.',
    `- [ ] Advanced settings → AI label: **${ig.isAiGenerated ? 'On' : 'Off'}**.`,
    `- [ ] Share to feed: ${settings.publishing.instagram.shareToFeed ? 'On' : 'Off'}.`,
    pkg.disclosures.sponsorship ? `- [ ] Paid partnership label ON (${pkg.disclosures.sponsorship}).` : '',
    ] : []),
    '',
    ...(facebook ? [
    '## Facebook Reels (your Page → Create reel, or Meta Business Suite → Create reel)',
    '- [ ] Upload `video.mp4` on the Page (not your personal profile); Facebook Reels are 3-90 seconds.',
    '- [ ] Description: paste `facebook/description.txt` (the approved Instagram caption).',
    `- [ ] AI info label: **${ig.isAiGenerated ? 'On' : 'Off'}**.`,
    pkg.disclosures.sponsorship ? `- [ ] Paid partnership label ON (${pkg.disclosures.sponsorship}).` : '',
    ] : []),
    '',
    '## After posting',
    '- [ ] In the app: Studio → this item → "Record manual post" and paste each post URL, so analytics can track it.',
    instagram && settings.export.carousel ? '- [ ] Optional second post: the `carousel/` slides as an Instagram feed post 2-4 days after the Reel.' : '',
  ].filter((l) => l !== '').join('\n');
}

export async function exportPackage({ db, settings, contentId, actor = 'owner', dir: dirOverride = null, expectedApprovalId }) {
  const item = getItem(db, contentId);
  if (!['approved', 'scheduled', 'published', 'uploading', 'failed'].includes(item.state) || !item.approved_version_id) {
    throw conflict('Only approved content can be exported', 'Approve the current version first.');
  }
  const approval = activeApproval(db, contentId);
  if (!approval) throw conflict('No active approval found');
  if (expectedApprovalId !== undefined && approval.id !== expectedApprovalId) throw conflict('The approval changed while this page was open', 'Open the video again, then export.');
  const render = db.get('SELECT * FROM renders WHERE id = ?', approval.render_id);
  const version = await verifyIntegrity(db, approval.version_id, render);
  if (version.content_hash !== approval.content_hash || render.video_sha256 !== approval.video_sha256) {
    throw conflict('The approved content no longer matches what was reviewed', 'Review the current version again.');
  }
  const qc = latestQc(db, approval.version_id);
  const acknowledged = parseJson(approval.acknowledged_json, []);
  const overrides = parseJson(approval.overrides_json, []);
  if (!qc || qc.render_id !== render.id || !qcCleared(qc, { acknowledged, overrides }).ok) {
    throw conflict('Current quality requirements need a new review before export', 'Edit/save a new version, preview it and acknowledge its current quality checks.');
  }
  // The cover goes out exactly as approved: if it was changed after approval, refuse the export the
  // same way publishPost holds the post (publisher.js ~588). Sending a different cover than the one
  // he reviewed is a silent content change.
  const coverSha = await chosenCoverSha(render);
  if (coverSha !== (approval.cover_sha256 ?? null)) {
    throw conflict(
      'The chosen cover was changed after approval',
      'Look at the cover in Studio, then approve again (no new render is needed).'
    );
  }
  const pkg = version.package;
  const evidence = pkg.sources.map((s) => s.evidenceId).filter(Boolean).map((id) => db.get('SELECT id, status, last_checked_at FROM evidence WHERE id = ?', id)).filter(Boolean);
  const day = localDate(new Date(), settings.publishing.timezone);
  const dir = dirOverride ?? path.join(paths.exports, `${day}_${slugify(pkg.topic.title, 40)}_v${version.version_no}`);
  fs.mkdirSync(path.join(dir, 'youtube'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'instagram'), { recursive: true });

  fs.copyFileSync(render.video_path, path.join(dir, 'video.mp4'));
  if (render.cover_path && fs.existsSync(render.cover_path)) fs.copyFileSync(render.cover_path, path.join(dir, 'cover.png'));
  for (const [src, name] of [[render.srt_path, 'captions.srt'], [render.vtt_path, 'captions.vtt']]) if (src && fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, name));

  const yt = pkg.platforms.youtube;
  const ig = pkg.platforms.instagram;
  fs.writeFileSync(path.join(dir, 'youtube', 'title.txt'), yt.title, 'utf8');
  fs.writeFileSync(path.join(dir, 'youtube', 'description.txt'), yt.description, 'utf8');
  fs.writeFileSync(path.join(dir, 'youtube', 'tags.txt'), yt.tags.join(', '), 'utf8');
  fs.writeFileSync(path.join(dir, 'youtube', 'upload-settings.json'), JSON.stringify({ privacyStatus: settings.publishing.youtube.privacyStatus, categoryId: settings.publishing.youtube.categoryId, selfDeclaredMadeForKids: settings.publishing.youtube.selfDeclaredMadeForKids, containsSyntheticMedia: yt.containsSyntheticMedia }, null, 2));
  fs.writeFileSync(path.join(dir, 'instagram', 'caption.txt'), ig.caption, 'utf8');
  fs.writeFileSync(path.join(dir, 'instagram', 'settings.json'), JSON.stringify({ media_type: 'REELS', share_to_feed: settings.publishing.instagram.shareToFeed, is_ai_generated: ig.isAiGenerated, thumb_offset_ms: settings.publishing.instagram.thumbOffsetMs }, null, 2));
  const timings = parseJson(render.timings_json);
  fs.writeFileSync(path.join(dir, 'script.md'), scriptMarkdown(pkg, timings, render.video_sha256), 'utf8');
  fs.writeFileSync(path.join(dir, 'sources.md'), sourcesMarkdown(pkg, evidence), 'utf8');
  const targets = targetPlatforms(item);
  if (targets.includes('facebook')) {
    fs.mkdirSync(path.join(dir, 'facebook'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'facebook', 'description.txt'), ig.caption, 'utf8');
  }
  fs.writeFileSync(path.join(dir, 'checklist.md'), checklistMarkdown(pkg, approval, settings, item.scheduled_at, targets), 'utf8');
  let carousel = null;
  if (targets.includes('instagram') && settings.export.carousel) {
    try {
      carousel = writeCarousel({ pkg, settings, dir, assetRow: (id) => (id ? db.get('SELECT kind, path FROM assets WHERE id = ?', id) : null) });
    } catch (err) {
      carousel = { files: [], issues: [`carousel could not be built: ${err.message}`] };
    }
  }
  const manifest = {
    status: 'EXPORTED — NOT PUBLISHED',
    sample: Boolean(item.sample),
    sampleLabel: item.sample_label,
    contentId,
    targetPlatforms: targets,
    versionId: version.id,
    versionNo: version.version_no,
    packageHash: version.content_hash,
    videoSha256: render.video_sha256,
    coverSha256: coverSha,
    approvalId: approval.id,
    approvedAt: approval.created_at,
    renderId: render.id,
    ...(timings?.timingReceipt && { timingReceipt: scriptTimes(pkg, timings, render.video_sha256).receipt }), // Slice 1A: verified | failed (a legacy render: no field)
    durationSeconds: render.duration_s,
    generation: pkg.generation,
    exportedAt: nowIso(),
    carouselIssues: carousel?.issues ?? [],
    files: fs.readdirSync(dir, { recursive: true }).map(String),
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const id = newId('exp');
  db.run('INSERT INTO exports (id, content_id, version_id, dir_path, manifest_json, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, contentId, version.id, dir, JSON.stringify(manifest), nowIso());
  db.audit(actor, 'content.export', contentId, { dir });
  return { exportId: id, dir, manifest };
}
