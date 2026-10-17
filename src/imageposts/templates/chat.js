// Chat Screenshot: a phone chat. The wallpaper, a green chat bar with the contact, bubbles (theirs white at the left,
// yours green at the right, with time and ticks), a rotated stamp saying how it went (RISHTA KHARAB / RISHTA SAFE),
// the prompt in a chat-app window, and a green call-to-action bar. Story: the message you got → the wrong reply →
// the prompt → the reply the AI wrote.
import {
  W, H, M, CW, FOOT, MARKER, iconSvg, label, richText, plainText, pill, textWidth, cutout, promptWindow, tipLine, ctaBar, photoPanel, footNote, aiPhotoTag, fitLine,
} from './frame.js';

const GREEN = '#0B5C4F';
const INK = '#111B21';
const MUTED = '#54656F';
const MARK = { kind: 'marker', bg: MARKER, color: INK };

export const theme = () => ({
  ink: INK, muted: MUTED, ring: GREEN, pillBg: GREEN, pillInk: '#FFFFFF', teaser: GREEN, chipInk: INK, chipBorder: MUTED,
  defs: '<pattern id="wallA" width="56" height="56" patternUnits="userSpaceOnUse"><circle cx="28" cy="28" r="2.3" fill="#3C2814" fill-opacity="0.07"/></pattern>' +
    '<pattern id="wallB" width="34" height="34" patternUnits="userSpaceOnUse" x="17" y="21"><circle cx="17" cy="17" r="1.7" fill="#3C2814" fill-opacity="0.05"/></pattern>' +
    '<filter id="bubbleShadow" x="-5%" y="-5%" width="110%" height="120%"><feDropShadow dx="0" dy="2" stdDeviation="1.6" flood-color="#000000" flood-opacity="0.13"/></filter>',
  background: `<rect width="${W}" height="${H}" fill="#EAE3D9"/><rect width="${W}" height="${H}" fill="url(#wallA)"/><rect width="${W}" height="${H}" fill="url(#wallB)"/>`,
});

const initials = (name) => String(name).replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/** The green bar at the top of a chat: back arrow, the contact's round initials, name, "online", video icon. */
function chatBar(contact) {
  const y = 140;
  const cy = y + 62;
  return `<rect x="0" y="${y}" width="${W}" height="124" fill="${GREEN}"/>` +
    `<g transform="rotate(180 59 ${cy})">${iconSvg('arrow-right', { x: 36, y: cy - 23, size: 46, color: '#FFFFFF', stroke: 2.6 })}</g>` +
    `<circle cx="150" cy="${cy}" r="42" fill="#F59E0B"/>` + label(initials(contact), { x: 150, y: cy + 12, size: 34, color: '#FFFFFF', anchor: 'middle' }) +
    label(contact, { x: 214, y: cy - 6, size: 40, color: '#FFFFFF' }) +
    label('online', { x: 214, y: cy + 30, size: 26, weight: 600, color: '#FFFFFF', opacity: 0.75 }) +
    iconSvg('video', { x: W - 40 - 50, y: cy - 25, size: 50, color: '#FFFFFF', stroke: 2.2 });
}

/** A rectangle with its own radius per corner (a chat bubble has one sharp corner at its tail). */
function roundedPath(x, y, w, h, [tl, tr, br, bl]) {
  return `M${x + tl} ${y} H${x + w - tr} Q${x + w} ${y} ${x + w} ${y + tr} V${y + h - br} Q${x + w} ${y + h} ${x + w - br} ${y + h} H${x + bl} Q${x} ${y + h} ${x} ${y + h - bl} V${y + tl} Q${x} ${y} ${x + tl} ${y} Z`;
}

/** One message bubble; returns { svg, height }. */
function bubble(m, { y, size = 46, faded = false, tick = null }) {
  const maxText = 760;
  const t0 = richText({ text: m.text, x: 0, y: 0, maxWidth: maxText, maxSize: size, minSize: 30, weight: 600, lh: 1.32, maxLines: 5, color: INK, accent: MARK });
  const lineW = Math.min(maxText, Math.max(...t0Widths(m.text, t0.size)));
  const timeW = m.time ? textWidth(m.time, 24, 600) + (tick ? 44 : 0) : 0;
  const w = Math.round(Math.max(lineW, timeW + 20) + 60);
  const h = Math.round(24 + t0.height + (m.time ? 8 + 29 : 0) + 20);
  const out = m.from === 'out';
  const x = out ? W - 50 - w : 50;
  const body = richText({ text: m.text, x: x + 30, y: y + 24, maxWidth: maxText, maxSize: t0.size, minSize: t0.size, weight: 600, lh: 1.32, maxLines: 5, color: INK, accent: MARK });
  const op = faded ? ' opacity="0.55"' : '';
  let time = '';
  if (m.time) {
    const ty = y + h - 20;
    const right = x + w - 26;
    const ticks = tick ? iconSvg('check', { x: right - 30, y: ty - 24, size: 30, color: tick, stroke: 3 }) + iconSvg('check', { x: right - 42, y: ty - 24, size: 30, color: tick, stroke: 3 }) : '';
    time = label(m.time, { x: right - (tick ? 48 : 0), y: ty - 2, size: 24, weight: 600, color: '#667781', anchor: 'end' }) + ticks;
  }
  const corners = out ? [30, 8, 30, 30] : [8, 30, 30, 30];
  return { svg: `<g${op}><path d="${roundedPath(x, y, w, h, corners)}" fill="${out ? '#D9FDD3' : '#FFFFFF'}" filter="url(#bubbleShadow)"/>${body.svg}${time}</g>`, height: h, overflow: t0.overflow };
}

/** The widths of a message's wrapped lines (to size the bubble to its text). */
function t0Widths(text, size) {
  const words = String(text).replace(/\*/g, '').split(/\s+/).filter(Boolean);
  const space = textWidth(' ', size, 600);
  const lines = [];
  let cur = 0;
  for (const w of words) {
    const ww = textWidth(w, size, 600);
    if (cur && cur + space + ww > 760) {
      lines.push(cur);
      cur = ww;
    } else cur = cur ? cur + space + ww : ww;
  }
  lines.push(cur);
  return lines;
}

/** The rotated stamp: RISHTA KHARAB in red, RISHTA SAFE in green; smaller when the slide has less room left. */
function stamp(s, { y, maxSize = 92 }) {
  const color = s.tone === 'good' ? '#079455' : '#D92D20';
  const t = plainText({ text: s.text.toUpperCase(), x: 0, y: 0, maxWidth: 760, maxSize, minSize: Math.min(48, maxSize), maxLines: 1, color, lsEm: 0.05 });
  const w = Math.round(textWidth(s.text.toUpperCase(), t.size, 800, t.size * 0.05) + 2 * 38 + 22);
  const h = Math.round(t.size * 1.0 + 28 + 22);
  const x = Math.round((W - w) / 2 - (s.tone === 'good' ? -40 : 40));
  const rot = s.tone === 'good' ? -8 : -11;
  const inner = `<rect x="${x + 5.5}" y="${y + 5.5}" width="${w - 11}" height="${h - 11}" rx="24" fill="#FFFFFF" fill-opacity="0.35" stroke="${color}" stroke-width="11"/>` +
    label(s.text.toUpperCase(), { x: x + w / 2, y: y + h / 2 + t.size * 0.36, size: t.size, color, ls: Math.round(t.size * 0.05), anchor: 'middle' });
  return { svg: `<g opacity="0.93" transform="rotate(${rot} ${x + w / 2} ${y + h / 2})">${inner}</g>`, height: h + 40, overflow: t.overflow };
}

const contactOf = (post) => post.slides[0]?.context?.from ?? 'Chat';

function cover(slide, ctx) {
  const { creator, total } = ctx;
  const ctxMsg = slide.context;
  const parts = [chatBar(ctxMsg?.from ?? 'Chat')];
  const overflow = [];
  parts.push(pill('Aaj', { x: W / 2, y: 296, size: 26, weight: 700, bg: '#FFFFFF', fg: MUTED, padX: 26, height: 46, anchor: 'middle' }).svg.replace('fill="#FFFFFF"', 'fill="#FFFFFF" fill-opacity="0.75"'));
  let y = 370;
  if (ctxMsg) {
    const b = bubble({ from: 'in', text: ctxMsg.text, time: '9:41 PM' }, { y });
    parts.push(b.svg);
    y += b.height;
    if (b.overflow) overflow.push('message');
  }
  // the hook on a white card, slightly tilted, left of his photo
  const cardY = Math.max(y + 60, 700);
  const hook = richText({ text: slide.hook, x: 0, y: 0, maxWidth: 548, maxSize: 80, minSize: 50, lsEm: -0.025, lh: 1.04, maxLines: 4, color: INK, accent: MARK });
  const sub = slide.sub ? plainText({ text: slide.sub, x: 0, y: 0, maxWidth: 548, maxSize: 40, minSize: 30, weight: 600, lh: 1.3, maxLines: 3, color: MUTED }) : null;
  const cardH = 46 + hook.height + (sub ? 22 + sub.height : 0) + 50;
  const card = `<g transform="rotate(-2 ${50 + 320} ${cardY + cardH / 2})"><rect x="50" y="${cardY}" width="640" height="${cardH}" rx="40" fill="#FFFFFF" filter="url(#tplShadow)"/>` +
    richText({ text: slide.hook, x: 96, y: cardY + 46, maxWidth: 548, maxSize: hook.size, minSize: hook.size, lsEm: -0.025, lh: 1.04, maxLines: 4, color: INK, accent: MARK }).svg +
    (sub ? plainText({ text: slide.sub, x: 96, y: cardY + 46 + hook.height + 22, maxWidth: 548, maxSize: sub.size, minSize: sub.size, weight: 600, lh: 1.3, maxLines: 3, color: MUTED }).svg : '') + '</g>';
  if (creator?.onCover) parts.push(cutout(creator, { cx: 890, cy: 1105, fh: 245, id: 'coverCut' }).svg, aiPhotoTag(creator, ctx.settings, { right: W - M, bottom: FOOT - 6 }));
  parts.push(card);
  if (hook.overflow) overflow.push('hook');
  if (sub?.overflow) overflow.push('subtitle');
  const cue = pill(`Prompt andar · ${total} slide`, { x: M, y: FOOT - 68, size: 32, bg: GREEN, fg: '#FFFFFF', icon: 'copy', padX: 30, height: 68 });
  parts.push(cue.svg);
  if (cardY + cardH > FOOT - 68 - 20) overflow.push('cover text runs into the swipe cue');
  return { svg: parts.join(''), overflow, footer: false };
}

function chat(slide, ctx) {
  const parts = [chatBar(contactOf(ctx.post))];
  const overflow = [];
  const repeated = ctx.post.slides[0]?.context?.text;
  let y = 310;
  const tickColor = slide.stamp?.tone === 'good' ? '#53BDEB' : '#8696A0';
  slide.messages.forEach((m, i) => {
    const old = i === 0 && slide.messages.length > 1 && m.text === repeated;
    const b = bubble(m, { y, size: old ? 40 : 46, faded: old, tick: m.from === 'out' ? tickColor : null });
    parts.push(b.svg);
    if (b.overflow) overflow.push('message');
    y += b.height + 40;
  });
  let bottom = y - 40;
  if (slide.stamp) {
    // the stamp takes the room left above the note (or the bar): full size when it fits, smaller when not
    const gap = 60;
    const room = ctx.floor - (slide.note ? 150 : 0) - (bottom + gap);
    const s = stamp(slide.stamp, { y: bottom + gap, maxSize: Math.max(40, Math.min(92, room - 90)) });
    parts.push(s.svg);
    if (s.overflow) overflow.push('stamp');
    bottom += gap + s.height;
  }
  if (slide.note) {
    const t = plainText({ text: slide.note, x: 0, y: 0, maxWidth: CW - 72, maxSize: 52, minSize: 34, lh: 1.2, maxLines: 2, color: INK });
    const h = t.height + 60;
    const top = Math.max(bottom + 30, Math.min(1060, ctx.floor - h));
    parts.push(`<rect x="${M}" y="${top}" width="${CW}" height="${h}" rx="30" fill="#FFFFFF"/>` +
      plainText({ text: slide.note, x: M + 36, y: top + 30, maxWidth: CW - 72, maxSize: t.size, minSize: t.size, lh: 1.2, maxLines: 2, color: INK }).svg);
    if (t.overflow) overflow.push('note');
    bottom = top + h;
  }
  return { svg: parts.join(''), bottom, overflow };
}

function prompt(slide, ctx) {
  const head = iconSvg('sparkles', { x: M, y: 168, size: 44, color: GREEN, stroke: 2.4 }) +
    label(String(slide.label).toUpperCase(), { x: M + 60, y: 205, size: 36, color: GREEN, ls: 3 });
  const win = promptWindow(slide.prompt, { y: 250, maxBottom: ctx.floor - (slide.note ? 150 : 0) });
  let bottom = 250 + win.height;
  let tip = '';
  const overflow = win.overflow ? ['prompt'] : [];
  if (slide.note) {
    const t = tipLine(slide.note, { y: bottom + 50, maxBottom: ctx.floor });
    tip = t.svg;
    bottom += 50 + t.height;
    if (t.overflow) overflow.push('note');
  }
  return { svg: head + win.svg + tip, bottom, overflow };
}

/** Steps, a list or a point on a white card over the wallpaper (green numbers or ticks). */
function card(slide, ctx) {
  const items = slide.type === 'steps' ? slide.steps : slide.type === 'list' ? slide.items : null;
  const head = richText({ text: slide.heading, x: M + 44, y: 214, maxWidth: CW - 88, maxSize: 60, minSize: 40, lh: 1.12, maxLines: 2, color: INK, accent: MARK });
  const parts = [];
  const overflow = head.overflow ? ['heading'] : [];
  let y = 214 + head.height + 40;
  if (items) {
    items.forEach((it, i) => {
      const t = richText({ text: it, x: M + 44 + 84, y, maxWidth: CW - 88 - 84, maxSize: 46, minSize: 30, weight: 700, lh: 1.25, maxLines: 3, color: INK, accent: MARK });
      parts.push(`<circle cx="${M + 44 + 30}" cy="${y + 28}" r="30" fill="${GREEN}"/>` + (slide.type === 'steps'
        ? label(String(i + 1), { x: M + 44 + 30, y: y + 40, size: 32, color: '#FFFFFF', anchor: 'middle' })
        : iconSvg('check', { x: M + 44 + 14, y: y + 12, size: 32, color: '#FFFFFF', stroke: 3 })), t.svg);
      if (t.overflow) overflow.push('item');
      y += Math.max(60, t.height) + 34;
    });
    y -= 34;
  } else {
    const b = richText({ text: slide.body, x: M + 44, y, maxWidth: CW - 88, maxSize: 52, minSize: 34, weight: 600, lh: 1.32, maxLines: 9, color: INK, accent: MARK });
    parts.push(b.svg);
    if (b.overflow) overflow.push('text');
    y += b.height;
  }
  const bg = `<rect x="${M}" y="170" width="${CW}" height="${y - 170 + 50}" rx="36" fill="#FFFFFF" filter="url(#tplShadow)"/>`;
  return { svg: bg + head.svg + parts.join(''), bottom: y + 50, overflow };
}

function shot(slide, ctx) {
  const img = ctx.shots?.[slide.assetId];
  if (!img) return { svg: '', bottom: 170, overflow: ['screenshot missing'] };
  const cap = slide.caption ? richText({ text: slide.caption, x: M, y: 0, maxWidth: CW, maxSize: 50, minSize: 34, weight: 700, lh: 1.2, maxLines: 4, color: INK, accent: MARK }) : null;
  const top = slide.heading ? 250 : 180;
  const head = slide.heading ? label(slide.heading.replace(/\*/g, ''), { x: M, y: 205, size: 40, color: GREEN }) : '';
  const h = Math.max(320, Math.min(760, ctx.floor - top - (cap ? cap.height + 46 : 0)));
  const parts = [head, photoPanel(img, { x: M, y: top, w: CW, h, credit: slide.credit, id: 'slidePhoto', fit: img.photo ? 'slice' : 'meet' })];
  let bottom = top + h;
  const overflow = [];
  if (cap) {
    parts.push(richText({ text: slide.caption, x: M, y: bottom + 46, maxWidth: CW, maxSize: cap.size, minSize: cap.size, weight: 700, lh: 1.2, maxLines: 4, color: INK, accent: MARK }).svg);
    bottom += 46 + cap.height;
    if (cap.overflow) overflow.push('caption');
  }
  if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
  if (img.photo && !slide.credit) overflow.push('photo has no credit line');
  return { svg: parts.join(''), bottom, overflow };
}

export const draw = { cover, chat, prompt, steps: card, list: card, point: card, shot };

/** The call to action as the green bar at the bottom of the last chat (the AI note above it, when it is on). */
export function cta(slide, ctx) {
  const bar = ctaBar(slide, { bg: GREEN });
  const note = footNote(ctx.post, ctx.settings);
  const line = note ? fitLine(note, { x: M, y: bar.top - 58, maxWidth: CW, maxSize: 25, minSize: 18, color: MUTED }) : null;
  return { svg: (line?.svg ?? '') + bar.svg, top: line ? bar.top - 58 : bar.top, overflow: [bar.overflow && 'call to action', line?.overflow && 'note'].filter(Boolean) };
}
