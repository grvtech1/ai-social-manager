// Move: code-card — animated code editor overlay with progressive line reveal.
// M07 spec: 8f slide-in per line from x=-20; cursor 3f on/3f off 2 cycles;
// optional security scan: red highlight rect + magnifying glass on flagged line.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
import { clamp, lerp, prog } from '../shared/ease.js';
import { settle, pop, TYPE_SCALE } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';

const n2 = (v) => Math.round(v * 100) / 100;
// Strip XML-forbidden control chars before escaping HTML entities.
const esc = (s) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Spec constants (30 fps) ───────────────────────────────────────────────────
const FPS               = 30;
const CARD_W            = 900;
const CARD_H            = 540;
const CARD_RX           = 16;
const BG_DARK           = '#1e1e1e';
const MAX_LINES_VISIBLE = 8;
const FADE_OPACITY      = 0.5;

// Line animation: 8f slide-in from x=-20
const LINE_ANIM_F       = 8;
const LINE_ANIM_S       = LINE_ANIM_F / FPS;    // 0.267 s

// Cursor: 3f on, 3f off, 2 cycles
const CURSOR_ON_F       = 3;
const CURSOR_CYCLE_F    = 6;                     // 3 on + 3 off
const CURSOR_CYCLES     = 2;
const CURSOR_BLINK_F    = CURSOR_CYCLES * CURSOR_CYCLE_F;  // 12f
const CURSOR_BLINK_S    = CURSOR_BLINK_F / FPS;            // 0.400 s
const CURSOR_W          = 8;   // 4–14 px (cursor rect width)
const CURSOR_H          = 32;  // base cursor height (scaled with line height)

// Slot: line slide-in + cursor blink
const SLOT_F            = LINE_ANIM_F + CURSOR_BLINK_F;    // 20f
const SLOT_S            = SLOT_F / FPS;                    // 0.667 s

// Security scan
const HIGHLIGHT_RECT_F  = 12;
const HIGHLIGHT_RECT_S  = HIGHLIGHT_RECT_F / FPS;  // 0.400 s
const MAG_GLASS_F       = 18;
const MAG_GLASS_S       = MAG_GLASS_F / FPS;       // 0.600 s
// Pulse stripe: 2 cycles × 6f, fires after magnifying glass settles
const PULSE_CYCLE_F     = 6;
const PULSE_CYCLES_COUNT = 2;
const PULSE_TOTAL_F     = PULSE_CYCLE_F * PULSE_CYCLES_COUNT;  // 12f
const PULSE_TOTAL_S     = PULSE_TOTAL_F / FPS;                 // 0.400 s

// Entrance / exit (linear opacity ramp so mid-entrance is between 0 and 1)
const ENTRANCE_DUR      = 10 / FPS;   // 0.333 s = DURATIONS.short
const EXIT_DUR          = 0.2;

// Layout
const HEADER_H          = 40;
const CODE_PAD_LEFT     = 16;
const CODE_PAD_RIGHT    = 16;
const CODE_FONT_SIZE    = 28;  // base font size >= TYPE_SCALE.minimum (28)
const CODE_LINE_H       = 40;  // base line height
const CODE_TEXT_W       = CARD_W - CODE_PAD_LEFT - CODE_PAD_RIGHT;  // 868 px
const CODE_PAD          = 8;   // padding applied above and below the code body (each side)

// 0.6 advance ratio for monospace estimation
const MONO_ADVANCE      = 0.6;

// ── Monospace width measurement ───────────────────────────────────────────────

function measureMono(text, size) {
  const sz = size ?? CODE_FONT_SIZE;
  return String(text).length * sz * MONO_ADVANCE;
}

// ── Token-boundary line wrap ──────────────────────────────────────────────────
// Splits on whitespace so full identifiers/operators are never cut mid-token.

function wrapCodeLine(line, fontSize = CODE_FONT_SIZE, textW = CODE_TEXT_W) {
  const tokens = String(line).split(/(\s+)/);
  const subLines = [];
  let cur = '';
  for (const tok of tokens) {
    const candidate = cur + tok;
    if (cur === '' || measureMono(candidate, fontSize) <= textW) {
      cur = candidate;
    } else {
      if (cur.trim()) subLines.push(cur);
      cur = tok.trimStart();
    }
  }
  if (cur) subLines.push(cur);
  return subLines.length ? subLines : [''];
}

// ── Content zone geometry ─────────────────────────────────────────────────────
// Returns effective line height and font size so the content zone is always
// >= 55% filled (visual density bar). Accepts the actual inner card height so
// neo (inner = 522 px) computes correctly after the FACE_ZONES cap.

function contentGeometry(lineCount, cardH) {
  const h     = cardH ?? CARD_H;
  const count = Math.max(1, Math.min(lineCount, MAX_LINES_VISIBLE));
  const contentZoneH = h - HEADER_H - 8;
  const minLineH = Math.ceil((0.55 * contentZoneH) / count);
  const maxLineH = Math.floor(contentZoneH / count);
  const effectiveLineH = Math.min(maxLineH, Math.max(CODE_LINE_H, minLineH));
  // Font size scales with line height; capped at 60 px; never below TYPE_SCALE.minimum
  const effectiveFontSize = Math.max(CODE_FONT_SIZE, Math.min(Math.floor(effectiveLineH * 0.65), 60));
  const effectiveCursorH  = Math.max(CURSOR_H, Math.floor(effectiveLineH * 0.75));
  return { effectiveLineH, effectiveFontSize, effectiveCursorH };
}

// ── Move export ───────────────────────────────────────────────────────────────

export const move = {
  id: 'code-card',
  version: 1,

  defaults: Object.freeze({
    lines: [
      'const limit = params.limit ?? 10;',
      'const rows  = store.getAll();',
      'const active = rows.filter(r =>',
      '  r.enabled === true',
      ');',
      'return active.slice(0, limit);',
    ],
    language: 'javascript',
  }),

  paramsSchema: Object.freeze({
    lines:         { type: 'list',   label: 'Code lines',                              default: ['const x = 1;'] },
    language:      { type: 'text',   label: 'Language',                                default: 'javascript' },
    highlightLine: { type: 'number', label: 'Highlight line index (0-based, optional)', default: undefined },
  }),

  validate(params) {
    const { lines, highlightLine } = params ?? {};
    if (!Array.isArray(lines))        return { ok: false, reason: 'lines must be an array' };
    if (lines.length === 0)           return { ok: false, reason: 'lines must not be empty' };
    if (lines.length > 40)            return { ok: false, reason: 'code-card accepts at most 40 lines' };
    for (const l of lines) {
      if (typeof l !== 'string')      return { ok: false, reason: 'each line must be a string' };
      if (l.length > 200)             return { ok: false, reason: 'each line must be 200 chars or fewer' };
    }
    if (highlightLine !== undefined && highlightLine !== null) {
      if (!Number.isInteger(highlightLine) || highlightLine < 0 || highlightLine >= lines.length) {
        return { ok: false, reason: `highlightLine ${highlightLine} is out of range [0, ${lines.length - 1}]` };
      }
    }
    return { ok: true };
  },

  size(params, tokens) {
    const pad   = panelPad(tokens);
    const lines = Array.isArray(params?.lines) ? params.lines : [];
    const count = Math.max(1, Math.min(lines.length || 1, MAX_LINES_VISIBLE));
    // coordinator decision 2 + issue B fix: card hugs content.
    // innerH = titlebar + lines × lineHeight + 2 × padding, capped at CARD_H.
    const innerH = Math.min(HEADER_H + count * CODE_LINE_H + 2 * CODE_PAD, CARD_H);
    // coordinator decision 1: outer (innerH + neo pad) capped at CARD_H so neo fits in FACE_ZONES.
    return { w: CARD_W + pad, h: Math.min(innerH + pad, CARD_H) };
  },

  frame(t, d, params, tokens) {
    const p          = { ...move.defaults, ...(params ?? {}) };
    const lines      = Array.isArray(p.lines) ? p.lines : [];
    const hlLine     = (typeof p.highlightLine === 'number' && Number.isInteger(p.highlightLine))
      ? p.highlightLine : null;

    const isNeo  = tokens?.panelKind === 'outline-offset';
    const ow     = tokens?.outlineWidth ?? 0;
    const accent = tokens?.accent ?? '#3A5BFF';
    const pad    = panelPad(tokens);
    const W      = CARD_W;
    const svgW   = W + pad;
    // coordinator decision 2 + issue B fix: card hugs content (same formula as size()).
    // innerH = titlebar + lines × lineHeight + 2 × padding, capped at CARD_H.
    // coordinator decision 1: outer capped at CARD_H so neo fits in FACE_ZONES.card.h.
    const _count = Math.max(1, Math.min(lines.length || 1, MAX_LINES_VISIBLE));
    const _innerH = Math.min(HEADER_H + _count * CODE_LINE_H + 2 * CODE_PAD, CARD_H);
    const svgH   = Math.min(_innerH + pad, CARD_H);
    const H      = svgH - pad;

    // ── Entrance / exit (linear opacity so mid-entrance is between 0 and 1) ──
    const entK       = ENTRANCE_DUR > 0 ? clamp(t / ENTRANCE_DUR) : 1;
    const sc         = lerp(0.9, 1, pop(entK));
    const entOpacity = entK;                       // linear: 0→1 over ENTRANCE_DUR
    const exitStart  = Math.max(d - EXIT_DUR, ENTRANCE_DUR);
    const exitK      = clamp((t - exitStart) / EXIT_DUR);
    const exitDeltaY = n2(exitK * exitK * 6);
    const opacity    = n2(entOpacity * (1 - exitK));

    const cx  = W / 2;
    const cy  = H / 2;
    const tdx = n2(cx * (1 - sc));
    const tdy = n2(cy * (1 - sc) + exitDeltaY);

    const isPink = tokens?.panelKind === 'gradient';

    // ── Panel ─────────────────────────────────────────────────────────────────
    const filterDef = panelFilterDef(tokens, 'cc-sh');
    const clipPad   = isNeo ? Math.ceil((tokens?.outlineWidth ?? 8) / 2) : 0;
    const clipDef   = `<clipPath id="cc-clip"><rect x="${-clipPad}" y="${-clipPad}" width="${W + 2 * clipPad}" height="${H + 2 * clipPad}" rx="${CARD_RX}"/></clipPath>`;
    const { beforeClip, background } = panelElements(tokens, {
      x: 0, y: 0, w: W, h: H, r: CARD_RX, seed: 0, filterId: 'cc-sh',
    });

    // ── Content geometry (density: >= 55% content zone) ───────────────────────
    // Pass inner H so neo (H=522) correctly scales lines within its reduced content zone.
    const { effectiveLineH, effectiveFontSize, effectiveCursorH } = contentGeometry(lines.length, H);

    // ── Build content ─────────────────────────────────────────────────────────
    let out = background;

    // Dark code area covers the FULL card face so no paper colour bleeds through the outline.
    // Content (header, code) is positioned at codeAreaX/Y which is inset by outlineWidth for neo.
    out += `<rect x="0" y="0" width="${W}" height="${H}" fill="${BG_DARK}"/>`;

    // codeAreaX/Y: inset by outlineWidth for neo so content sits inside the black outline.
    const codeAreaX = isNeo ? ow : 0;
    const codeAreaY = isNeo ? ow : 0;
    const codeAreaW = W - (isNeo ? 2 * ow : 0);
    const codeAreaH = H - (isNeo ? 2 * ow : 0);

    // Header bar (window chrome): pink uses higher accent opacity for visual distinction
    const headerAccentOp = isPink ? 0.38 : 0.12;
    out += `<rect x="${codeAreaX}" y="${codeAreaY}" width="${codeAreaW}" height="${HEADER_H}" fill="${accent}" fill-opacity="${headerAccentOp}"/>`;
    // Pink: add a solid magenta stripe at the bottom of the header so it reads as a distinct
    // style at a glance (blue header is subtle blue-tint; pink must show clear magenta accent).
    if (isPink) {
      out += `<rect x="${codeAreaX}" y="${n2(codeAreaY + HEADER_H - 4)}" width="${codeAreaW}" height="4" fill="${accent}"/>`;
    }

    // Window control dots
    const dotY = n2(codeAreaY + HEADER_H / 2);
    const DOT_COLORS = ['#ff5f57', '#febc2e', '#28c840'];
    for (let di = 0; di < 3; di++) {
      out += `<circle cx="${n2(codeAreaX + 16 + di * 20)}" cy="${dotY}" r="6" fill="${DOT_COLORS[di]}"/>`;
    }

    // File label in header
    out += `<text x="${n2(codeAreaX + 80)}" y="${n2(codeAreaY + HEADER_H * 0.68)}" `
      + `font-family="Roboto Mono, monospace" font-size="${CODE_FONT_SIZE}" `
      + `fill="#cccccc" fill-opacity="0.7">${esc(p.language)}</text>`;

    // Neo accent stripe inset by outlineWidth so black outline runs unbroken
    if (isNeo) {
      out += `<rect x="${ow}" y="${ow}" width="${W - 2 * ow}" height="8" fill="${accent}"/>`;
    }

    // ── Determine which lines have entered by time t ──────────────────────────
    const enteredIdxs = [];
    for (let i = 0; i < lines.length; i++) {
      const lineStart = ENTRANCE_DUR + i * SLOT_S;
      if (t < lineStart) break;
      enteredIdxs.push(i);
    }
    const enteredCount = enteredIdxs.length;

    // Visible window: last MAX_LINES_VISIBLE entered lines
    const firstVisible = Math.max(0, enteredCount - MAX_LINES_VISIBLE);

    // Code body starts below header
    const codeBodyY = codeAreaY + HEADER_H + 8;

    // ── Render entered lines (skip scrolled-off: vi < firstVisible) ──────────
    for (let vi = firstVisible; vi < enteredIdxs.length; vi++) {
      const i         = enteredIdxs[vi];
      const lineStart = ENTRANCE_DUR + i * SLOT_S;
      const lineAnimK = prog(t, lineStart, LINE_ANIM_S);
      const lineEased = settle(lineAnimK);
      const slideX    = n2(lerp(-20, 0, lineEased));
      // Oldest visible line fades to FADE_OPACITY once lines start scrolling off.
      // Condition: this is the first visible slot AND at least one line has scrolled off.
      const lineOp    = (vi === firstVisible && firstVisible > 0) ? FADE_OPACITY : 1.0;

      const rowIdx = vi - firstVisible;
      const lineY  = n2(codeBodyY + rowIdx * effectiveLineH + effectiveFontSize);

      // Security scan: highlight overlay + left-border stripe + magnifying glass
      if (hlLine === i && lineAnimK >= 1) {
        const scanStart = lineStart + LINE_ANIM_S;
        const rectK     = prog(t, scanStart, HIGHLIGHT_RECT_S);
        if (rectK > 0) {
          const rectEased = settle(rectK);
          const rectY     = n2(lineY - effectiveFontSize);
          const rectH     = effectiveLineH;

          // Red semi-transparent overlay: full width, lower opacity so left-border stripe reads
          // as the primary accent (not the other way around).
          out += `<rect x="0" y="${rectY}" width="${W}" height="${rectH}" fill="rgba(220,38,38,0.15)" opacity="${n2(rectEased)}"/>`;

          // Left-border stripe at x=0 (4 px, full line height): the spec primary accent element.
          // Width <= 16, height >= 20 — satisfies the thin-stripe quality bar.
          out += `<rect x="0" y="${rectY}" width="4" height="${rectH}" fill="#dc2626" opacity="${n2(rectEased)}"/>`;

          // Pulsing left-border stripe: 2 × 6f cycles after magnifying glass settles.
          // Opacity sequence: 0→1→0→1→0 over 12f (two pulses).
          const pulseStart = scanStart + MAG_GLASS_S;
          if (t >= pulseStart && t < pulseStart + PULSE_TOTAL_S) {
            const phaseT       = t - pulseStart;
            const frameInCycle = Math.floor((phaseT + 1e-9) * FPS) % PULSE_CYCLE_F;
            const pulseOn      = frameInCycle < 3;
            const pulseOp      = n2(pulseOn ? 1 : 0);
            out += `<rect x="0" y="${rectY}" width="4" height="${rectH}" fill="#dc2626" opacity="${pulseOp}"/>`;
          }
        }

        // Magnifying glass: travels from off-card upper-right to the flagged line (18f Settle).
        // Starts at (+80, -60) relative to the rest position so the path is clearly visible.
        const magK = prog(t, lineStart + LINE_ANIM_S, MAG_GLASS_S);
        if (magK > 0) {
          const magEased  = settle(magK);
          const magEndX   = n2(W - CODE_PAD_RIGHT - 44);
          const magEndY   = n2(lineY - effectiveFontSize / 2);
          // Start off-card upper-right: +80px in X, -60px in Y relative to rest position.
          const magStartX = n2(magEndX + 80);
          const magStartY = n2(magEndY - 60);
          const magCurX   = n2(lerp(magStartX, magEndX, magEased));
          const magCurY   = n2(lerp(magStartY, magEndY, magEased));
          // Motion blur on first 6 frames of travel (makes path readable in stills).
          const inMotion    = magK < 6 / MAG_GLASS_F;
          const magBlurAttr = inMotion ? ` filter="url(#cc-mgblur)"` : '';
          out += `<g id="magnify" opacity="${n2(magEased)}" transform="translate(${magCurX},${magCurY})"${magBlurAttr}>`
            + `<circle cx="0" cy="0" r="14" fill="none" stroke="#dc2626" stroke-width="3"/>`
            + `<line x1="10" y1="10" x2="22" y2="22" stroke="#dc2626" stroke-width="3" stroke-linecap="round"/>`
            + `</g>`;
        }
      }

      // Code text (token-wrapped with effective font size)
      const subLines = wrapCodeLine(lines[i] ?? '', effectiveFontSize, CODE_TEXT_W);
      for (let si = 0; si < subLines.length; si++) {
        const subY = n2(lineY + si * effectiveLineH);
        out += `<text x="${n2(CODE_PAD_LEFT + slideX)}" y="${subY}" `
          + `font-family="Roboto Mono, monospace" font-size="${effectiveFontSize}" `
          + `fill="#d4d4d4" opacity="${lineOp}">${esc(subLines[si])}</text>`;
      }

      // Cursor after line finishes entering (most recent line only)
      const isMostRecent = (vi === enteredIdxs.length - 1);
      if (isMostRecent && lineAnimK >= 1) {
        const blinkStart = lineStart + LINE_ANIM_S;
        const blinkEnd   = blinkStart + CURSOR_BLINK_S;
        if (t >= blinkStart && t <= blinkEnd) {
          const phase         = t - blinkStart;
          const frameInCycle  = Math.floor((phase + 1e-9) * FPS) % CURSOR_CYCLE_F;
          const cursorVisible = frameInCycle < CURSOR_ON_F;
          if (cursorVisible) {
            const subLine0 = subLines[0] ?? '';
            const cursorX  = n2(CODE_PAD_LEFT + measureMono(subLine0, effectiveFontSize));
            const cursorY  = n2(lineY - effectiveFontSize + (effectiveLineH - effectiveCursorH) / 2);
            out += `<rect x="${cursorX}" y="${cursorY}" width="${CURSOR_W}" height="${effectiveCursorH}" fill="#d4d4d4"/>`;
          }
        }
      }
    }

    // ── Pre-populate upcoming lines at FADE_OPACITY (visual density fill) ─────
    // Shows lines not yet entered as ghost placeholders so the card is never empty.
    const windowUsed    = enteredCount - firstVisible;
    const upcomingStart = enteredCount;
    for (let i = upcomingStart; i < lines.length; i++) {
      const rowIdx = windowUsed + (i - upcomingStart);
      if (rowIdx >= MAX_LINES_VISIBLE) break;
      const lineY = n2(codeBodyY + rowIdx * effectiveLineH + effectiveFontSize);
      const subLines = wrapCodeLine(lines[i] ?? '', effectiveFontSize, CODE_TEXT_W);
      for (let si = 0; si < subLines.length; si++) {
        const subY = n2(lineY + si * effectiveLineH);
        out += `<text x="${n2(CODE_PAD_LEFT)}" y="${subY}" `
          + `font-family="Roboto Mono, monospace" font-size="${effectiveFontSize}" `
          + `fill="#d4d4d4" opacity="${FADE_OPACITY}">${esc(subLines[si])}</text>`;
      }
    }

    // Neo: re-draw the 8 px black outline ON TOP of the dark code area so it reads as a solid
    // border — the background rect's stroke is partially hidden by the dark fill above it.
    if (isNeo) {
      out += `<rect x="0" y="0" width="${W}" height="${H}" rx="${CARD_RX}" fill="none" stroke="#111111" stroke-width="8"/>`;
    }

    // ── Compose SVG ───────────────────────────────────────────────────────────
    // cc-mgblur: 1 px X / 3 px Y gaussian — directional blur on the glass during first 6f.
    const motionBlurDef = `<filter id="cc-mgblur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1 3"/></filter>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}${motionBlurDef}</defs>`
      + `<g opacity="${n2(opacity)}" transform="translate(${tdx},${tdy}) scale(${n2(sc)})">`
      + beforeClip
      + `<g clip-path="url(#cc-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
  },

  spans(d, params) {
    const lines     = Array.isArray(params?.lines) ? params.lines : [];
    const hlLine    = typeof params?.highlightLine === 'number' ? params.highlightLine : null;
    const lineCount = lines.length;

    const lastLineEnd = ENTRANCE_DUR + Math.max(0, lineCount - 1) * SLOT_S + LINE_ANIM_S + CURSOR_BLINK_S;
    let scanEnd = 0;
    if (hlLine !== null && hlLine < lineCount) {
      scanEnd = ENTRANCE_DUR + hlLine * SLOT_S + LINE_ANIM_S + MAG_GLASS_S + PULSE_TOTAL_S;
    }
    const contentEnd = Math.max(lastLineEnd, scanEnd, ENTRANCE_DUR + EXIT_DUR);
    const end        = Math.min(contentEnd, d);
    return [[0, Math.max(end, EXIT_DUR)]];
  },
};
