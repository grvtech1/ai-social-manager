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
    const bare = waiting.replace(/^your /, '');
    const what = bare.charAt(0).toUpperCase() + bare.slice(1);
    const length = estimate ? ` Script lagbhag ${estimate.seconds} s ki hai; pauses ke liye waqt rakho.` : '';
    return { who: 'you', text: `${what} record karo — "Record voice / camera" button (ya "Layout & media" me upload karo).${length}`, action: 'record' };
  }
  if (working) {
    if (ops?.paused?.worker || worker?.running === false) return { who: 'you', text: 'Kaam queue me hai, par worker paused/stopped hai. Operations me resume karo.', action: 'operations' };
    if (worker?.current?.cancelling) return { who: 'you', text: 'Ek timed-out job cleanup kar rahi hai. Operations kholo — agli job ruki hai.', action: 'operations' };
    const what = working.type === 'content.render' ? 'Video render ho raha hai' : working.type === 'content.qc' ? 'Naye render ki QC chal rahi hai' : working.type === 'content.script' ? 'Script taiyaar ho rahi hai' : 'Is video pe kaam chal raha hai';
    return { who: 'app', text: `${what}${working.status === 'queued' ? ' (queued)' : ''}. App page update karega.` };
  }
  const selected = currentPosts(item, posts);
  const pending = selected.find(p => ['needs_reconciliation', 'processing_remote', 'uploading', 'scheduled_remote', 'pending', 'scheduled', 'missed', 'held_for_review', 'failed'].includes(p.state));
  if (pending && ['approved', 'scheduled', 'uploading', 'published', 'failed'].includes(item.state)) {
    const platform = PLATFORMS[pending.platform];
    if (['needs_reconciliation', 'processing_remote', 'uploading'].includes(pending.state)) return { who: 'you', text: `${platform}: ${stateLabel(pending.state)}. Publishing kholke platform check karo, phir retry — publish confirm nahi hua.`, action: 'posts' };
    if (['pending', 'scheduled', 'scheduled_remote'].includes(pending.state)) return { who: 'app', text: `${platform} scheduled hai; publish confirm nahi hua abhi. Publishing me time dekho.`, action: 'posts' };
    return { who: 'you', text: `${platform} me issue hai: ${stateLabel(pending.state)}. ${pending.recovery_hint ?? 'Publishing kholke post inspect karo, phir retry karo.'}`, action: 'posts' };
  }
  if (item.state === 'review_required') {
    if (!qc || (render && qc.render_id !== render.id)) return { who: 'you', text: 'Is render ki QC baaki hai. Approve se pehle QC chalao.', action: 'qc' };
    const fails = qc.checks.filter(c => c.status === 'fail');
    if (fails.length) {
      // Fails split into two groups: those that must be fixed (safety / platform / file-integrity rules)
      // and those that are taste-based and can be published anyway with a named reason.
      const mustFix = fails.filter(f => !OVERRIDABLE.has(f.id));
      if (mustFix.length) {
        const f = mustFix[0];
        return { who: 'you', text: `Pehle ye theek karo: ${f.label}. ${f.detail} ${f.fix ?? ''}`.trim(), action: 'fix' };
      }
      // Every fail is overridable — he can fix them or approve with "Publish anyway" and a reason.
      return { who: 'you', text: `${plural(fails.length, 'check')} me issue hai. Fix karo, ya Quality checks me "I like it — publish anyway" choose karo ek reason ke saath.`, action: 'approve' };
    }
    if (qc.result === 'fail') return { who: 'you', text: 'Quality report fail hai. QC kholke findings dekho aur dobara chalao.', action: 'qc' };
    const open = qc.checks.filter(c => c.status === 'warn' || c.status === 'manual').length;
    return { who: 'you', text: open ? `Video dekho, ${plural(open, 'check')} tick karo, approve karo.` : 'Video dekho, approve karo.', action: 'approve' };
  }
  if (item.state === 'published') {
    const missing = targetPlatforms(item).filter(p => !selected.some(x => x.platform === p && confirmed(x)));
    if (missing.length) return { who: 'you', text: `${missing.map(p => PLATFORMS[p]).join(' aur ')} pe publish record nahi hua. Approved package upload karo, phir "Record manual post" karo ya Publishing dekho.`, action: 'manual' };
    const open = due.find(d => targetPlatforms(item).includes(d.platform) && d.label);
    if (open) return { who: 'you', text: `${PLATFORMS[open.platform]} post ke ${open.label} numbers daalo (Analytics → Numbers due).`, action: 'numbers' };
    return { who: 'done', text: 'Sab platforms pe publish record ho gaya. Performance check-ins due hone pe aayenge.' };
  }
  if (item.state === 'approved') {
    if (reviewRequired) return { who: 'you', text: 'Quality requirements badal gayi. Nayi version edit/save karo, preview karo, phir approve karo.', action: 'edit' };
    if (mode === 'export_only') return { who: 'you', text: `Package export karo, ${targetPlatforms(item).map(p => PLATFORMS[p]).join(' aur ')} pe upload karo, phir har link ka "Record manual post" karo.`, action: 'export' };
    const disabled = enabledPlatforms && targetPlatforms(item).filter(p => !enabledPlatforms.includes(p));
    if (disabled?.length) return { who: 'you', text: `${disabled.map(p => PLATFORMS[p]).join(' aur ')} Setup me enable karo automatic publish ke liye, ya manually export karo.`, action: 'setup' };
    const missing = accounts && targetPlatforms(item).filter(p => accounts[p]?.status !== 'connected');
    if (missing?.length) return { who: 'you', text: `${missing.map(p => PLATFORMS[p]).join(' aur ')} ka account Publishing me connect karo. Abhi manually export bhi kar sakte ho.`, action: 'connections' };
    return { who: 'you', text: 'Approved version publish karo, ya package export karke khud upload karo.', action: 'publish' };
  }
  if (item.state === 'scheduled' || item.state === 'uploading') return { who: 'you', text: 'Publishing kholke scheduled/uploading post check karo. Publish confirm nahi hua abhi.', action: 'posts' };
  if (item.state === 'rendered') return { who: 'you', text: 'Render taiyaar hai; review se pehle QC chalao.', action: 'qc' };
  if (item.state === 'failed') return { who: 'you', text: `Kuch fail hua${item.state_reason ? `: ${item.state_reason}` : ''}. Job error dekho, phir retry karo.`, action: 'regen' };
  // Lines that are in no take and have no decision yet block the AI Edit join. Show this before the
  // generic "create preview" step so he knows exactly why the render is not starting on its own.
  if (aiEditWaitingCount > 0 && item.state === 'scripted') {
    return { who: 'you', text: `${plural(aiEditWaitingCount, 'line')} kisi take me nahi ${aiEditWaitingCount === 1 ? 'hai' : 'hain'}. Chhod do ya dobara record karke choose karo — AI Edit ruka hai.`, action: 'aiedit_waiting' };
  }
  if (item.state === 'scripted') return { who: 'you', text: 'Script aur inputs taiyaar hain. Preview render banao.', action: 'render' };
  if (['idea', 'researched'].includes(item.state)) return { who: 'you', text: 'Koi script job active nahi. Script taiyaar karo aage badhne ke liye.', action: 'script' };
  return { who: 'done', text: `Ye video ${stateLabel(item.state)} hai.` };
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
