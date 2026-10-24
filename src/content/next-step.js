// One concrete action, based on current inputs, jobs and target-platform results.
import { OVERRIDABLE } from '../qc/override.js';
const STATE_LABELS = Object.freeze({ idea: 'idea', researched: 'idea researched', scripted: 'script ready', rendered: 'rendered', review_required: 'ready for your review', approved: 'approved', scheduled: 'scheduled', uploading: 'uploading', published: 'published', rejected: 'rejected', failed: 'failed', cancelled: 'cancelled', expired: 'expired' });
export const stateLabel = state => STATE_LABELS[state] ?? String(state ?? '').replace(/_/g, ' ');
const PLATFORMS = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// An item that never chose: YouTube and Instagram (a Facebook Page is opt-in, see publishablePlatforms).
const DEFAULT_TARGETS = Object.freeze(['youtube', 'instagram']);
export function targetPlatforms(item) {
  const configured = item.targetPlatforms ?? (item.target_platforms_json ? JSON.parse(item.target_platforms_json) : null);
  return [...new Set((configured ?? DEFAULT_TARGETS).filter(p => PLATFORMS[p]))];
}
// Facebook follows Instagram: a video made for Instagram may also go to the Facebook Page (the same 9:16 video and
// approved caption) without being a target; only an explicit Facebook target asks for a Facebook post.
// The Studio's Publish window repeats this rule (publishTargets in public/js/views/studio.js): keep the two in step.
export function publishablePlatforms(item) {
  const targets = targetPlatforms(item);
  return targets.includes('instagram') && !targets.includes('facebook') ? [...targets, 'facebook'] : targets;
}
export function currentPosts(item, posts) {
  return posts.filter(p => publishablePlatforms(item).includes(p.platform) && (!item.current_version_id || !p.version_id || p.version_id === item.current_version_id));
}
const confirmed = p => p.state === 'published';

export function nextStep({ item, render = null, qc = null, jobs = [], posts = [], due = [], estimate = null, mode = 'export_only', recordingNeeded, accounts = null, ops = null, worker = null, enabledPlatforms = null, reviewRequired = false, aiEditWaitingCount = 0 }) {
  const working = jobs.find(j => ['queued', 'running'].includes(j.status));
  const waiting = recordingNeeded === undefined ? /^Waiting for (.+)$/.exec(item.state_reason ?? '')?.[1] : recordingNeeded;
  if (waiting && !['approved', 'scheduled', 'uploading', 'published', 'cancelled', 'rejected'].includes(item.state) && working?.type !== 'content.script') {
    const what = waiting.replace(/^your /, '');
    const length = estimate ? ` The script is estimated at about ${estimate.seconds} s; allow time for natural pauses.` : '';
    return { who: 'you', text: `Record your ${what}: "Record voice / camera" (or upload it under "Layout & media").${length}`, action: 'record' };
  }
  if (working) {
    if (ops?.paused?.worker || worker?.running === false) return { who: 'you', text: 'Work is queued, but the worker is paused or stopped. Open Operations to resume it.', action: 'operations' };
    if (worker?.current?.cancelling) return { who: 'you', text: 'A timed-out job is still cleaning up. Open Operations; the next job is held until cleanup finishes.', action: 'operations' };
    const what = working.type === 'content.render' ? 'Rendering the video' : working.type === 'content.qc' ? 'Running the quality checks on the new render' : working.type === 'content.script' ? 'Preparing the script' : 'Working on this video';
    return { who: 'app', text: `${what}${working.status === 'queued' ? ' (queued)' : ''}. The app will update this page.` };
  }
  const selected = currentPosts(item, posts);
  const pending = selected.find(p => ['needs_reconciliation', 'processing_remote', 'uploading', 'scheduled_remote', 'pending', 'scheduled', 'missed', 'held_for_review', 'failed'].includes(p.state));
  if (pending && ['approved', 'scheduled', 'uploading', 'published', 'failed'].includes(item.state)) {
    const platform = PLATFORMS[pending.platform];
    if (['needs_reconciliation', 'processing_remote', 'uploading'].includes(pending.state)) return { who: 'you', text: `${platform}: ${stateLabel(pending.state)}. Open Publishing and check the platform before retrying; publication is not confirmed yet.`, action: 'posts' };
    if (['pending', 'scheduled', 'scheduled_remote'].includes(pending.state)) return { who: 'app', text: `${platform} is scheduled; it is not yet confirmed published. Check Publishing for the planned time.`, action: 'posts' };
    return { who: 'you', text: `${platform} needs attention: ${stateLabel(pending.state)}. ${pending.recovery_hint ?? 'Open Publishing to inspect this post before retrying.'}`, action: 'posts' };
  }
  if (item.state === 'review_required') {
    if (!qc || (render && qc.render_id !== render.id)) return { who: 'you', text: 'Quality checks have not finished on this render. Run them before approval.', action: 'qc' };
    const fails = qc.checks.filter(c => c.status === 'fail');
    if (fails.length) {
      // Fails split into two groups: those that must be fixed (safety / platform / file-integrity rules)
      // and those that are taste-based and can be published anyway with a named reason.
      const mustFix = fails.filter(f => !OVERRIDABLE.has(f.id));
      if (mustFix.length) {
        const f = mustFix[0];
        return { who: 'you', text: `Fix first: ${f.label}. ${f.detail} ${f.fix ?? ''}`.trim(), action: 'fix' };
      }
      // Every fail is overridable — he can fix them or approve with "Publish anyway" and a reason.
      return { who: 'you', text: `${plural(fails.length, 'check')} ${fails.length === 1 ? 'needs' : 'need'} attention. Fix the issue, or open Quality checks and choose "I like it — publish anyway" with a one-line reason.`, action: 'approve' };
    }
    if (qc.result === 'fail') return { who: 'you', text: 'This quality report has a blocking result. Inspect Quality checks and rerun them to obtain the specific findings before approval.', action: 'qc' };
    const open = qc.checks.filter(c => c.status === 'warn' || c.status === 'manual').length;
    return { who: 'you', text: open ? `Watch the video, tick the ${plural(open, 'check')} and approve.` : 'Watch the video and approve.', action: 'approve' };
  }
  if (item.state === 'published') {
    const missing = targetPlatforms(item).filter(p => !selected.some(x => x.platform === p && confirmed(x)));
    if (missing.length) return { who: 'you', text: `Publication is not recorded for ${missing.map(p => PLATFORMS[p]).join(' and ')}. Upload the approved package there, then "Record manual post", or inspect Publishing.`, action: 'manual' };
    const open = due.find(d => targetPlatforms(item).includes(d.platform) && d.label);
    if (open) return { who: 'you', text: `Type the ${open.label} numbers of the ${PLATFORMS[open.platform]} post (Analytics → Numbers due).`, action: 'numbers' };
    return { who: 'done', text: 'Publication is recorded on all selected platforms. Performance check-ins appear when due; missing metrics are not assumed to be zero.' };
  }
  if (item.state === 'approved') {
    if (reviewRequired) return { who: 'you', text: 'Current quality requirements need a new review. Edit/save a new version, then preview and approve its current checks before export or publishing.', action: 'edit' };
    if (mode === 'export_only') return { who: 'you', text: `Export the package, upload it to ${targetPlatforms(item).map(p => PLATFORMS[p]).join(' and ')}, then "Record manual post" with each link.`, action: 'export' };
    const disabled = enabledPlatforms && targetPlatforms(item).filter(p => !enabledPlatforms.includes(p));
    if (disabled?.length) return { who: 'you', text: `Enable ${disabled.map(p => PLATFORMS[p]).join(' and ')} in Setup for automatic publishing, or export and upload manually.`, action: 'setup' };
    const missing = accounts && targetPlatforms(item).filter(p => accounts[p]?.status !== 'connected');
    if (missing?.length) return { who: 'you', text: `Connect ${missing.map(p => PLATFORMS[p]).join(' and ')} in Publishing for automatic posting. You can export and upload manually now.`, action: 'connections' };
    return { who: 'you', text: 'Publish the approved version, or export the package and upload it yourself.', action: 'publish' };
  }
  if (item.state === 'scheduled' || item.state === 'uploading') return { who: 'you', text: 'Open Publishing to check the scheduled/uploading post. Publication is not confirmed yet.', action: 'posts' };
  if (item.state === 'rendered') return { who: 'you', text: 'The render is ready; run quality checks before reviewing it.', action: 'qc' };
  if (item.state === 'failed') return { who: 'you', text: `Something failed${item.state_reason ? `: ${item.state_reason}` : ''}. Inspect the job error, then retry the required stage.`, action: 'regen' };
  // Lines that are in no take and have no decision yet block the AI Edit join. Show this before the
  // generic "create preview" step so he knows exactly why the render is not starting on its own.
  if (aiEditWaitingCount > 0 && item.state === 'scripted') {
    return { who: 'you', text: `${plural(aiEditWaitingCount, 'line')} ${aiEditWaitingCount === 1 ? 'is' : 'are'} in no take. Leave ${aiEditWaitingCount === 1 ? 'it' : 'them'} out or record again and choose — AI Edit waits before it joins.`, action: 'aiedit_waiting' };
  }
  if (item.state === 'scripted') return { who: 'you', text: 'Your script and inputs are ready. Create the preview render.', action: 'render' };
  if (['idea', 'researched'].includes(item.state)) return { who: 'you', text: 'No script job is active. Prepare the script to continue.', action: 'script' };
  return { who: 'done', text: `This video is ${stateLabel(item.state)}.` };
}

export function productionWorkflow({ item, version = null, render = null, posts = [], recordingNeeded = null, reviewRequired = false }) {
  const locked = !reviewRequired && ['approved', 'scheduled', 'uploading', 'published'].includes(item.state) && item.approved_version_id === item.current_version_id;
  const selected = currentPosts(item, posts);
  const published = targetPlatforms(item).length > 0 && targetPlatforms(item).every(p => selected.some(x => x.platform === p && confirmed(x)));
  const done = [true, Boolean(version), Boolean(version && !recordingNeeded), render?.status === 'succeeded', Boolean(locked), published, false];
  const labels = ['Topic', 'Script', 'Record', 'Preview', 'Approve', 'Publish', 'Learn'];
  const current = done.findIndex(v => !v);
  return labels.map((label, i) => ({ id: label.toLowerCase(), label, status: done[i] ? 'complete' : i === current ? 'current' : 'pending' }));
}
