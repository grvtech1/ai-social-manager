// Text for phone notifications (Telegram HTML). Pure functions over database rows.
import { tgEscape as e, CAPTION_MAX, TEXT_MAX } from './telegram-api.js';
import { formatLocal } from '../core/util.js';
import { PORT } from '../config.js';
import { CREATOR_ONLY_CHECK_IDS } from '../qc/check-classes.js';

const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

// Checks you can only judge with links or files in front of you are never acknowledged by phone.
// privacy.screen_scan: a recording not scanned, or shown unblurred, is looked at on the laptop, not waved through
// from a phone tap.
// The creator-only checks (creator review, presenter review, privacy screens) are his to judge by watching the video:
// the shared list in src/qc/check-classes.js, so Telegram and approve() never disagree.
const NEEDS_PC = new Set(['sources.verified', 'sources.fresh', 'assets.privacy', 'content.links', 'privacy.screen_scan', ...CREATOR_ONLY_CHECK_IDS]);
const MAX_PHONE_ITEMS = 4;

/**
 * Caption for a review message. `phoneApprovable` is true only when every warning/manual item
 * is listed in full (label and detail) in this caption — approving acknowledges exactly those.
 */
export function reviewCaption(d) {
  const { item, version, render, qc } = d;
  const pkg = version.package;
  const hook = pkg.hooks[pkg.recommendedHook]?.text ?? '';
  const count = (s) => qc.checks.filter((c) => c.status === s).length;
  const needs = qc.checks.filter((c) => c.status === 'warn' || c.status === 'manual');
  const head = [
    '<b>Ready for review</b>',
    `<b>${e(item.title)}</b>`,
    `${e(pkg.topic.series)} · ${render.duration_s.toFixed(0)} s · v${version.version_no}${item.sample ? ' · SAMPLE' : ''}`,
    `Hook: “${e(clip(hook, 140))}”`,
    `QC: ${qc.result} — ${count('fail')} fail · ${count('warn')} warn · ${count('manual')} manual`,
  ];
  const tail = ['', `YouTube title: ${e(clip(pkg.platforms.youtube.title, 100))}`];
  const pcNote = ['', `⚠️ ${needs.length} item(s) need the dashboard (links, files or details) — approve in the app (on the laptop or in the phone's browser).`];
  const listed = needs.length ? ['', 'Approving acknowledges:', ...needs.map((c) => `• <b>${e(c.label)}</b> — ${e(c.detail ?? '')}`)] : [];
  const phoneOk = needs.length <= MAX_PHONE_ITEMS && !needs.some((c) => NEEDS_PC.has(c.id));
  const full = [...head, ...listed, ...tail].join('\n');
  if (phoneOk && full.length <= CAPTION_MAX) return { caption: full, phoneApprovable: true };
  return { caption: clip([...head, ...pcNote, ...tail].join('\n'), CAPTION_MAX), phoneApprovable: false };
}

export function statusText({ ops, counts, next, failed24h, spend, tz }) {
  const lines = [
    '<b>AI Social Manager</b>',
    `Emergency stop: ${ops.emergencyStop ? '<b>ON</b>' : 'off'} · publishing ${ops.paused.publishing ? 'paused' : 'on'}`,
    `In review: ${counts.review} · approved, not scheduled: ${counts.approved} · scheduled: ${counts.scheduled}`,
    next ? `Next post: ${e(next.title)} (${next.platform}) at ${formatLocal(next.scheduled_at, tz)}` : 'Next post: none scheduled',
    `Failed or paused jobs (24 h): ${failed24h}`,
    `Spend today: $${Number(spend?.today ?? 0).toFixed(2)}`,
  ];
  return lines.join('\n');
}

/** One batched alert message per tick (keeps the chat quiet and under rate limits). */
export function alertText(events) {
  const lines = [];
  for (const ev of events) {
    if (ev.kind === 'job') lines.push(`⚠️ <b>${e(ev.type)}</b> ${ev.status}: ${e(clip(ev.error ?? '', 220))}`);
    if (ev.kind === 'qc_fail') lines.push(`⛔ QC blocked <b>${e(ev.title)}</b>: ${e(clip(ev.reasons, 220))}`);
    if (ev.kind === 'post') lines.push(`⚠️ ${ev.platform} post for <b>${e(ev.title)}</b> is ${ev.state.replace(/_/g, ' ')}: ${e(clip(ev.error ?? '', 200))}`);
    if (ev.kind === 'more') lines.push(e(ev.text));
    if (ev.kind === 'backup_copy') lines.push(`💾 The backup copy to <b>${e(ev.dir ?? '')}</b> failed: ${e(clip(ev.error ?? '', 200))}. The database backup on this laptop is fine; check that the folder is reachable (Google Drive for desktop running and signed in), then Setup → Advanced → backup folder.`);
    if (ev.kind === 'bundle') lines.push(`📦 Weekly bundle ready: <b>${ev.videos}</b> video(s) for ${ev.start} → ${ev.end}${ev.problems?.length ? ` (${ev.problems.length} could not be exported)` : ''}.\nOpen WEEK_PLAN.md in ${e(ev.dir)} and schedule them natively (~15 min).`);
    if (ev.kind === 'numbers_due' && ev.items.length) {
      const rows = ev.items.slice(0, 8).map((i) => `• <b>${e(clip(i.title, 70))}</b> (${e(i.platform)}, ${e(i.label)}): ${e(i.missing.join(', '))}`);
      const more = ev.items.length > rows.length ? `\n…aur ${ev.items.length - rows.length}` : '';
      lines.push(`📊 <b>Numbers bharne ka time</b> (${ev.items.length}):\n${rows.join('\n')}${more}\nApp → ${e(ev.items[0].where)} (Studio / Insights se dekh kar).`);
    }
    if (ev.kind === 'published')lines.push(`✅ Published on ${ev.platform}: <b>${e(ev.title)}</b>${ev.url ? `\n${e(ev.url)}` : ''}`);
    if (ev.kind === 'aiedit_waiting') lines.push(`🔴 AI Edit has stopped for <b>${e(ev.title)}</b>: ${Number(ev.missing) || 0} line(s) need your decision. <a href="http://localhost:${PORT}/#/studio/${e(ev.contentId ?? '')}">Studio → AI Edit kholein</a>`);
    // "Aaj ka plan" (src/planning/brief.js): one line per part, so a long one loses its last parts, not all of it.
    if (ev.kind === 'daily_brief' && ev.brief?.sections?.length) {
      lines.push(`☀️ <b>Today's plan</b> (${e(ev.brief.date ?? '')})`);
      for (const s of ev.brief.sections) lines.push(`${e(s.icon ?? '')} <b>${e(s.title ?? '')}</b>\n${(s.lines ?? []).map((l) => `• ${e(clip(String(l), 220))}`).join('\n')}`);
    }
  }
  // Telegram refuses a message over TEXT_MAX, and cutting through the middle would break an HTML tag: whole lines
  // are dropped from the end instead, with a pointer to where the rest is.
  const kept = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 2 > TEXT_MAX - 60) {
      kept.push(`…${lines.length - kept.length} more in the app (Operations).`);
      break;
    }
    kept.push(line);
    size += line.length + 2;
  }
  return kept.join('\n\n');
}

export const HELP_TEXT = [
  '<b>Commands</b>',
  '/status — what is waiting, scheduled and failing',
  '/queue — videos waiting for review (re-sends them)',
  '/stop — emergency stop: blocks all publishing immediately',
  '/resume — lift the emergency stop (asks to confirm)',
].join('\n');
