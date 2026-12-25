// One concrete action, based on current inputs, jobs and target-platform results.
import { isTasteCheck } from '../qc/override.js';
import { isNoVoice } from '../../public/js/no-voice.js';
import { holdKindOf } from './hold-reasons.js';
const STATE_LABELS = Object.freeze({ idea: 'idea', researched: 'idea researched', scripted: 'script ready', rendered: 'rendered', review_required: 'ready for your review', approved: 'approved', scheduled: 'scheduled', uploading: 'uploading', published: 'published', rejected: 'rejected', failed: 'failed', cancelled: 'cancelled', expired: 'expired' });
export const stateLabel = state => STATE_LABELS[state] ?? String(state ?? '').replace(/_/g, ' ');
const PLATFORMS = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
const PLAN_REASON = 'your OK on the picture plan';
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

export function nextStep({ item, render = null, qc = null, jobs = [], posts = [], due = [], estimate = null, mode = 'export_only', recordingNeeded, accounts = null, ops = null, worker = null, enabledPlatforms = null, reviewRequired = false, aiEditWaitingCount = 0, planHeld = false }) {
  const working = jobs.find(j => ['queued', 'running'].includes(j.status));
  // Held after a hand edit of a line until a new voice is made (src/content/line-edit-save.js): not a video waiting for his recording.
  const held = item.state === 'scripted' ? holdKindOf(item.state_reason) : null;
  // Waiting for his OK on the picture plan is not a recording to make (plan-approval.js PLAN_WAIT; this file also runs in the browser, so no import).
  const reasonWait = /^Waiting for (.+)$/.exec(item.state_reason ?? '')?.[1];
  const waiting = held ? null : recordingNeeded === undefined ? (reasonWait === PLAN_REASON ? null : reasonWait) : recordingNeeded;
  if (waiting && !['approved', 'scheduled', 'uploading', 'published', 'cancelled', 'rejected'].includes(item.state) && working?.type !== 'content.script') {
    const bare = waiting.replace(/^your /, '');
    const what = bare.charAt(0).toUpperCase() + bare.slice(1);
    const length = estimate ? ` Script is about ${estimate.seconds} s; leave time for pauses.` : '';
    return { who: 'you', text: `${what} — use "Record voice / camera" button (or upload in "Layout & media").${length}`, action: 'record' };
  }
  if (working) {
    if (ops?.paused?.worker || worker?.running === false) return { who: 'you', text: 'A job is waiting, but the background worker is paused or stopped. Resume it in Settings → Operations.', action: 'operations' };
    if (worker?.current?.cancelling) return { who: 'you', text: 'Cleaning up a timed-out job. Open Operations — the next job is held.', action: 'operations' };
    const what = working.type === 'content.render' ? 'Video rendering' : working.type === 'content.qc' ? 'Running QC on the new render' : working.type === 'content.script' ? 'Script being generated' : 'Working on this video';
    return { who: 'app', text: `${what}${working.status === 'queued' ? ' (queued)' : ''}. App will update the page.` };
  }
  // An AI-voice video is not made until its picture plan is approved: the next step is to look at it, there, where he can approve today.
  if (planHeld && !['approved', 'scheduled', 'uploading', 'published', 'cancelled', 'rejected'].includes(item.state)) return { who: 'you', text: 'Look at the picture plan, then approve it. The video is made after your OK.', action: 'plan' };
  if (held === 'stored') return { who: 'you', text: 'The words changed, so the saved voice no longer matches. Make a new AI voice.', action: 'aivoice' };
  if (held === 'animated') return { who: 'you', text: 'The words changed, so make a new voice first, then the animated video.', action: 'aivoice' };
  const selected = currentPosts(item, posts);
  // A post waiting for his own check goes first, whatever version it was made with, with the saved words that name his two ways out.
  const pending = posts.find(p => p.needsManualCheck && publishablePlatforms(item).includes(p.platform))
    ?? selected.find(p => ['needs_reconciliation', 'processing_remote', 'uploading', 'scheduled_remote', 'pending', 'scheduled', 'missed', 'held_for_review', 'failed'].includes(p.state));
  if (pending && ['approved', 'scheduled', 'uploading', 'published', 'failed'].includes(item.state)) {
    const platform = PLATFORMS[pending.platform];
    if (pending.needsManualCheck && pending.recovery_hint) return { who: 'you', text: `${platform}: ${pending.recovery_hint}`, action: 'posts' };
    if (['needs_reconciliation', 'processing_remote', 'uploading'].includes(pending.state)) return { who: 'you', text: `${platform}: ${stateLabel(pending.state)}. Check the platform via Publishing, then retry — publish not confirmed.`, action: 'posts' };
    if (['pending', 'scheduled', 'scheduled_remote'].includes(pending.state)) return { who: 'app', text: `${platform} is scheduled; publish not confirmed yet. Check Publishing for the time.`, action: 'posts' };
    return { who: 'you', text: `${platform} has an issue: ${stateLabel(pending.state)}. ${pending.recovery_hint ?? 'Open Publishing to inspect the post, then retry.'}`, action: 'posts' };
  }
  if (item.state === 'review_required') {
    if (!qc || (render && qc.render_id !== render.id)) return { who: 'you', text: 'QC for this render is pending. Run QC before approving.', action: 'qc' };
    const fails = qc.checks.filter(c => c.status === 'fail');
    if (fails.length) {
      // Fails split into two groups: those that must be fixed (safety / platform / file-integrity rules)
      // and those that are taste-based and can be published anyway with a named reason.
      const mustFix = fails.filter(f => !isTasteCheck(f));
      if (mustFix.length) {
        const f = mustFix[0];
        return { who: 'you', text: `Fix this first: ${f.label}. ${f.detail} ${f.fix ?? ''}`.trim(), action: 'fix' };
      }
      // Every fail is taste (src/qc/check-classes.js): he can fix them, or watch the video and accept them with one tick.
      return { who: 'you', text: `${plural(fails.length, 'check')} did not pass. Fix them, or watch the video and tick "I watched this version and it is fine as it is" in Quality checks.`, action: 'approve' };
    }
    if (qc.result === 'fail') return { who: 'you', text: 'Quality report failed. Open QC to see the findings and re-run.', action: 'qc' };
    const open = qc.checks.filter(c => c.status === 'warn' || c.status === 'manual').length;
    return { who: 'you', text: open ? `Watch the video, tick ${plural(open, 'check')}, then approve.` : 'Watch the video and approve.', action: 'approve' };
  }
  if (item.state === 'published') {
    const missing = targetPlatforms(item).filter(p => !selected.some(x => x.platform === p && confirmed(x)));
    if (missing.length) return { who: 'you', text: `Publish record missing for ${missing.map(p => PLATFORMS[p]).join(' and ')}. Upload the approved package, then "Record manual post" or open Publishing.`, action: 'manual' };
    const open = due.find(d => targetPlatforms(item).includes(d.platform) && d.label);
    if (open) return { who: 'you', text: `${PLATFORMS[open.platform]} post ke ${open.label} numbers daalo (Analytics → Numbers due).`, action: 'numbers' };
    return { who: 'done', text: 'Published to all platforms. Performance check-ins will appear when due.' };
  }
  if (item.state === 'approved') {
    if (reviewRequired) return { who: 'you', text: 'Quality requirements changed. Edit/save a new version, preview it, then approve.', action: 'edit' };
    if (mode === 'export_only') return { who: 'you', text: `Export the package, upload to ${targetPlatforms(item).map(p => PLATFORMS[p]).join(' and ')}, then "Record manual post" for each link.`, action: 'export' };
    const disabled = enabledPlatforms && targetPlatforms(item).filter(p => !enabledPlatforms.includes(p));
    if (disabled?.length) return { who: 'you', text: `Enable ${disabled.map(p => PLATFORMS[p]).join(' and ')} in Setup for automatic publishing, or export manually.`, action: 'setup' };
    const missing = accounts && targetPlatforms(item).filter(p => accounts[p]?.status !== 'connected');
    if (missing?.length) return { who: 'you', text: `Connect ${missing.map(p => PLATFORMS[p]).join(' and ')} account in Publishing. You can also export manually now.`, action: 'connections' };
    return { who: 'you', text: 'Publish the approved version, or export the package and upload yourself.', action: 'publish' };
  }
  if (item.state === 'scheduled' || item.state === 'uploading') return { who: 'you', text: 'Open Publishing to check the scheduled/uploading post. Publish not confirmed yet.', action: 'posts' };
  if (item.state === 'rendered') return { who: 'you', text: 'Render is ready; run QC before reviewing.', action: 'qc' };
  // no voice yet: trying again would fail again, so say what is missing and open the AI voice tool
  if (item.state === 'failed' && isNoVoice(item.state_reason)) return { who: 'you', text: 'This video has no voice yet. Make the AI voice, or record it yourself.', action: 'aivoice' };
  if (item.state === 'failed') return { who: 'you', text: `Something failed${item.state_reason ? `: ${item.state_reason}` : ''}. Check job error, then retry.`, action: 'regen' };
  // Lines that are in no take and have no decision yet block the AI Edit join. Show this before the
  // generic "create preview" step so he knows exactly why the render is not starting on its own.
  if (aiEditWaitingCount > 0 && item.state === 'scripted') {
    return { who: 'you', text: `${plural(aiEditWaitingCount, 'line')} not matched in any take. Drop or re-record and choose — AI Edit is waiting.`, action: 'aiedit_waiting' };
  }
  if (item.state === 'scripted') return { who: 'you', text: 'Script and inputs are ready. Create a preview render.', action: 'render' };
  if (['idea', 'researched'].includes(item.state)) return { who: 'you', text: 'No active script job. Create a script to continue.', action: 'script' };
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
