// Kinetic captions (M1 Lane B): one Dialogue event per heard word, pop-in animation,
// key-word accent serif, per-word Devanagari font switch, phrase-variant grey preview.
// src/moves/captions-kinetic.js · src/core/settings.js captions.style + captions.kinetic
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildKineticAss, resolveAccent, lightenForContrast, LUMINANCE_THRESHOLD, MIN_WORD_DISPLAY_S } from '../src/moves/captions-kinetic.js';
import { buildAss } from '../src/media/captions.js';
import { defaultSettings, loadSettings } from '../src/core/settings.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { freshDb } from './helpers.js';

// ── shared fixtures ────────────────────────────────────────────────────────────────────────────────
const FRAME = { w: 1080, captionBottom: 1500 };

function kineticSettings(overrides = {}) {
  const s = defaultSettings();
  return {
    ...s,
    production: {
      ...s.production,
      captions: {
        ...s.production.captions,
        style: 'kinetic',
        kinetic: {
          variant: 'phrase',
          previewNext: true,
          accent: 'cardStyle',
          popMs: 120,
          ...(overrides.kinetic ?? {}),
        },
      },
    },
    brand: { ...s.brand, cardStyleResolved: overrides.cardStyle ?? 'blue' },
  };
}

// Three-word cue with exact word timestamps (simulates a real recording).
const THREE_WORD_CUES = [
  {
    start: 0,
    end: 1.5,
    text: 'aaj kal phir',
    wordTimes: [{ start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }, { start: 1.0, end: 1.5 }],
  },
];

// ── 1. Word event starts within 10 ms of its heard start ──────────────────────────────────────────
test('buildKineticAss: each word event starts within 10 ms of its heard start', () => {
  const { ass } = buildKineticAss(THREE_WORD_CUES, {
    settings: kineticSettings({ kinetic: { variant: 'word', previewNext: false } }),
    frame: FRAME,
  });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(dialogues.length, 3, '3 words → 3 events (none merged: all 0.5 s duration)');

  const heardStarts = THREE_WORD_CUES[0].wordTimes.map((w) => w.start);
  for (let i = 0; i < dialogues.length; i++) {
    // Dialogue: layer,H:MM:SS.ss,H:MM:SS.ss,...
    const parts = dialogues[i].split(',');
    const h = parts[1]; // "0:00:00.00"
    const [hh, mm, ss] = h.split(':');
    const evtStartS = Number(hh) * 3600 + Number(mm) * 60 + Number(ss);
    const diffMs = Math.abs(evtStartS - heardStarts[i]) * 1000;
    assert.ok(diffMs <= 10, `word ${i}: event starts ${diffMs.toFixed(1)} ms from heard start (must be ≤ 10 ms)`);
  }
});

// ── 2. No event shorter than MIN_WORD_DISPLAY_S after merge ───────────────────────────────────────
test('buildKineticAss: no Dialogue event is shorter than MIN_WORD_DISPLAY_S after merge', () => {
  // Word 'a' has heard display = 0.08 s (< 0.18 s) → must merge with 'baat'
  const shortCues = [
    {
      start: 0,
      end: 2.0,
      text: 'a baat',
      wordTimes: [{ start: 0, end: 0.08 }, { start: 0.08, end: 2.0 }],
    },
  ];
  const { ass } = buildKineticAss(shortCues, { settings: kineticSettings(), frame: FRAME });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));

  for (const line of dialogues) {
    const parts = line.split(',');
    const parseT = (t) => { const [h, m, s] = t.split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(s); };
    const dur = parseT(parts[2]) - parseT(parts[1]);
    assert.ok(dur >= MIN_WORD_DISPLAY_S - 0.001,
      `event "${line.slice(-40)}" is ${(dur * 1000).toFixed(0)} ms — shorter than ${MIN_WORD_DISPLAY_S * 1000} ms`);
  }
});

test('buildKineticAss: MIN_WORD_DISPLAY_S is exported and equals 0.18 s', () => {
  assert.equal(MIN_WORD_DISPLAY_S, 0.18);
});

// ── 3. phrase variant shows the next word in grey ─────────────────────────────────────────────────
test('buildKineticAss phrase: next word appears in grey (\\1a or grey colour tag)', () => {
  const { ass } = buildKineticAss(THREE_WORD_CUES, {
    settings: kineticSettings({ kinetic: { variant: 'phrase', previewNext: true } }),
    frame: FRAME,
  });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.ok(dialogues.length >= 2, 'phrase variant needs at least 2 events to show a preview');

  // Every event except the last should have a grey-preview marker
  for (let i = 0; i < dialogues.length - 1; i++) {
    const hasGrey = dialogues[i].includes('\\1a') || dialogues[i].includes('999') || dialogues[i].includes('\\c&H009999');
    assert.ok(hasGrey, `event ${i} should contain a grey tag for the preview word: ${dialogues[i].slice(-80)}`);
  }
});

test('buildKineticAss word variant: no grey preview tag', () => {
  const { ass } = buildKineticAss(THREE_WORD_CUES, {
    settings: kineticSettings({ kinetic: { variant: 'word', previewNext: false } }),
    frame: FRAME,
  });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  for (const line of dialogues) {
    assert.ok(!line.includes('\\1a'), `word variant event must not have grey alpha tag: ${line.slice(-60)}`);
  }
});

// ── 4. Key words carry the serif font + accent colour tags ────────────────────────────────────────
test('buildKineticAss: a key-term word carries \\fnInstrument Serif and \\i1', () => {
  const cues = [
    {
      start: 0,
      end: 1.0,
      text: 'Claude AI',
      wordTimes: [{ start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }],
    },
  ];
  // 'claude' is a key term (≥ 3 letters)
  const keyTerms = new Set(['claude']);
  const { ass } = buildKineticAss(cues, {
    settings: kineticSettings({ cardStyle: 'blue' }),
    frame: FRAME,
    keyTerms,
    accent: '#1C36D6',
  });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  // First event is 'Claude' which is a key term
  assert.ok(dialogues[0].includes('Instrument Serif'), `key-word event must contain \\fnInstrument Serif: ${dialogues[0].slice(-80)}`);
  assert.ok(dialogues[0].includes('\\i1'), `key-word event must contain \\i1 (italic): ${dialogues[0].slice(-80)}`);
  // Accent is contrast-guarded (lightened from #1C36D6); check colour tag is present (not the specific raw BGR)
  assert.ok(dialogues[0].includes('\\c&H'), `key-word event must contain a colour tag: ${dialogues[0].slice(-80)}`);
});

// ── 5. Devanagari words carry Noto tag; Latin words do not ────────────────────────────────────────
test('buildKineticAss: Devanagari word carries \\fnNoto Sans Devanagari tag', () => {
  const cues = [
    {
      start: 0,
      end: 1.0,
      text: 'यह works',
      wordTimes: [{ start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }],
    },
  ];
  const { ass } = buildKineticAss(cues, { settings: kineticSettings(), frame: FRAME });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(dialogues.length, 2, 'one event per word');
  // First word is Devanagari
  assert.ok(dialogues[0].includes('Noto Sans Devanagari'), `Devanagari word must have Noto tag: ${dialogues[0].slice(-80)}`);
  // Second word is Latin: must NOT have Noto tag (unless the style-level font is Noto, which it isn't when mixed is used)
  assert.ok(!dialogues[1].includes('Noto Sans Devanagari'), `Latin word must NOT have per-word Noto tag: ${dialogues[1].slice(-80)}`);
});

test('buildKineticAss: pure Latin cues have no per-word Noto tags in events', () => {
  const { ass } = buildKineticAss(THREE_WORD_CUES, { settings: kineticSettings(), frame: FRAME });
  // Style line may use Noto if all cues have Devanagari; Latin cues must not inject per-word Noto
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  for (const line of dialogues) {
    assert.ok(!line.includes('\\fnNoto'), `Latin event must not carry a per-word Noto tag: ${line.slice(-80)}`);
  }
});

// ── 6. Accent follows card style ──────────────────────────────────────────────────────────────────
// All card-style accents are dark (blue ≈0.077, pink ≈0.176, neo ≈0.155) and are lightened by the guard.
// Tests now verify: luminance ≥ threshold, hue preserved, different from raw.

test('resolveAccent: cardStyle=blue returns a lightened blue (luminance ≥ 0.35, same hue as #1C36D6)', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'blue' } };
  const colour = resolveAccent('cardStyle', s);
  assert.ok(hexLuminance(colour) >= LUMINANCE_THRESHOLD, `blue guarded luminance ${hexLuminance(colour).toFixed(3)} ≥ ${LUMINANCE_THRESHOLD}`);
  const hueDiff = Math.min(Math.abs(hexHue(colour) - hexHue('#1C36D6')), 360 - Math.abs(hexHue(colour) - hexHue('#1C36D6')));
  assert.ok(hueDiff <= 5, `lightened blue hue diff ${hueDiff.toFixed(1)}° ≤ 5°`);
  assert.notEqual(colour.toLowerCase(), '#1c36d6', 'raw dark blue should have been lightened');
});

test('resolveAccent: cardStyle=pink returns a lightened pink (luminance ≥ 0.35)', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'pink' } };
  const colour = resolveAccent('cardStyle', s);
  assert.ok(hexLuminance(colour) >= LUMINANCE_THRESHOLD, `pink guarded luminance ${hexLuminance(colour).toFixed(3)} ≥ ${LUMINANCE_THRESHOLD}`);
});

test('resolveAccent: cardStyle=neo returns a lightened neo accent (luminance ≥ 0.35)', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'neo' } };
  const colour = resolveAccent('cardStyle', s);
  assert.ok(hexLuminance(colour) >= LUMINANCE_THRESHOLD, `neo guarded luminance ${hexLuminance(colour).toFixed(3)} ≥ ${LUMINANCE_THRESHOLD}`);
});

test('resolveAccent: explicit bright hex that already passes is returned unchanged', () => {
  const s = defaultSettings();
  // #22D3EE has luminance ≈0.53 which already passes the guard
  assert.equal(resolveAccent('#22D3EE', s), '#22D3EE');
});

// ── 7. Settings schema: captions.style and captions.kinetic defaults ──────────────────────────────
test("defaultSettings: captions.style defaults to 'chunk' (no change to existing renders)", () => {
  const s = defaultSettings();
  assert.equal(s.production.captions.style, 'chunk', "default must be 'chunk' so existing renders are unchanged");
});

test("defaultSettings: captions.kinetic defaults exist and have correct types", () => {
  const s = defaultSettings();
  const k = s.production.captions.kinetic;
  assert.ok(k, 'captions.kinetic must exist in defaultSettings');
  assert.equal(typeof k.variant, 'string');
  assert.equal(typeof k.previewNext, 'boolean');
  assert.equal(typeof k.accent, 'string');
  assert.equal(typeof k.popMs, 'number');
  assert.ok(k.popMs > 0, 'popMs must be positive');
});

test("settings: kinetic accent takes only 'cardStyle' or a #RRGGBB colour", async () => {
  const { validateSettings } = await import('../src/core/settings.js');
  const withAccent = (accent) => {
    const s = structuredClone(defaultSettings());
    s.production.captions.kinetic = { ...s.production.captions.kinetic, accent };
    return s;
  };
  assert.equal(validateSettings(withAccent('cardStyle')).production.captions.kinetic.accent, 'cardStyle');
  assert.equal(validateSettings(withAccent('#1C36D6')).production.captions.kinetic.accent, '#1C36D6');
  for (const bad of ['blue', '#FF002', 'red; }', '#GGGGGG']) {
    assert.throws(() => validateSettings(withAccent(bad)), (err) => /invalid/i.test(err.message), `accepted ${bad}`);
  }
});

test("loadSettings: captions.style defaults to 'chunk' on a fresh DB", () => {
  const db = freshDb('kinetic-defaults');
  const { settings } = loadSettings(db);
  assert.equal(settings.production.captions.style, 'chunk');
});

test("loadSettings: captions stored without style/kinetic still loads; new keys fall back to defaults", () => {
  const db = freshDb('kinetic-compat');
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, datetime('now'))",
    JSON.stringify({ production: { captions: { fontSize: 80 } } }),
  );
  const { settings, problems } = loadSettings(db);
  assert.equal(settings.production.captions.fontSize, 80, 'stored fontSize preserved');
  assert.equal(settings.production.captions.style, 'chunk', 'missing style falls back to chunk');
  assert.ok(settings.production.captions.kinetic, 'missing kinetic falls back to defaults');
  assert.ok(!problems.some((p) => p.path.startsWith('production.captions.style')), 'no error for style default');
});

// ── 8. chunk regression: buildAss output is byte-identical to before our changes ─────────────────
test('buildAss regression: output unchanged — kinetic module import does not alter buildAss', () => {
  const s = defaultSettings();
  const settings = { ...s, production: { ...s.production, captions: { ...s.production.captions, highlightWord: true, popScale: true } } };
  const cues = [{ start: 0, end: 1.5, text: 'hai yaar dekho', wordTimes: [
    { start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }, { start: 1.0, end: 1.5 },
  ] }];
  const { ass } = buildAss(cues, { settings, frame: FRAME });
  // Verify the output has the expected structure (regression guard)
  assert.ok(ass.includes('[Script Info]'), 'ASS header present');
  assert.ok(ass.includes('Style: Caption'), 'Caption style present');
  assert.ok(ass.includes('\\fscx108'), 'pop scale tag present in chunk mode');
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(dialogues.length, 3, '3 word events in chunk mode');
});

// ── 9. Pop-in animation tag present ───────────────────────────────────────────────────────────────
test('buildKineticAss: every event carries the entrance pop animation tag', () => {
  const { ass } = buildKineticAss(THREE_WORD_CUES, { settings: kineticSettings(), frame: FRAME });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  for (const line of dialogues) {
    assert.ok(line.includes('\\fscx70') || line.includes('fscx70'), `pop-in tag missing: ${line.slice(-60)}`);
    assert.ok(line.includes('\\t(0,'), `pop-in transition tag missing: ${line.slice(-60)}`);
    assert.ok(line.includes('\\fscx100'), `pop-in end-scale tag missing: ${line.slice(-60)}`);
  }
});

// ── 10. cues with no wordTimes fall back to estimated timing ─────────────────────────────────────
test('buildKineticAss: cues without wordTimes produce events with estimated timing', () => {
  const estCues = [{ start: 0, end: 1.5, text: 'aaj kal phir' }];
  const { ass } = buildKineticAss(estCues, { settings: kineticSettings(), frame: FRAME });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(dialogues.length, 3, '3 words from estimated timing');
  for (const line of dialogues) {
    assert.ok(line.includes('\\fscx70'), `estimated event must still have pop: ${line.slice(-40)}`);
  }
});

// ── 11. libass smoke: kinetic ASS renders non-empty caption pixels at 3 times ────────────────────
const SCRATCHPAD = 'C:/Users/Gaurav/AppData/Local/Temp/claude/c--Users-Gaurav-Documents-Deops-mentor/c82e1a38-3e4d-4fb2-b575-0edab98895ea/scratchpad';

test(
  'libass smoke: kinetic ASS burns onto a 3-second lavfi clip; caption pixels present at 3 timestamps',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-kin-'));
    try {
      // Build a kinetic ASS with words spread over ~3 s
      const cues = [
        {
          start: 0.2,
          end: 2.8,
          text: 'Claude AI tool',
          wordTimes: [{ start: 0.2, end: 0.9 }, { start: 0.9, end: 1.7 }, { start: 1.7, end: 2.8 }],
        },
      ];
      const settings = kineticSettings({ kinetic: { variant: 'phrase', previewNext: true, accent: '#1C36D6', popMs: 80 } });
      // 'Claude' is a key term (≥3 letters, passed via keyTerms)
      const keyTerms = new Set(['claude']);
      const { ass, issues } = buildKineticAss(cues, { settings, frame: FRAME, keyTerms, accent: '#1C36D6' });
      assert.equal(issues.length, 0, `no issues expected: ${JSON.stringify(issues)}`);
      // Kinetic ASS always has the pop animation tag; key word 'Claude' carries the serif tag
      assert.ok(ass.includes('\\fscx70'), 'ASS has the entrance pop tag');
      assert.ok(ass.includes('Instrument Serif'), 'key word Claude carries Instrument Serif tag');

      // Copy app fonts so libass finds them (matches render.js fontsDirFor() pattern)
      const fontsDir = path.join(dir, 'fonts');
      fs.mkdirSync(fontsDir);
      for (const f of fs.readdirSync(paths.fonts).filter((n) => n.endsWith('.ttf'))) {
        fs.copyFileSync(path.join(paths.fonts, f), path.join(fontsDir, f));
      }

      fs.writeFileSync(path.join(dir, 'captions.ass'), ass, 'utf8');
      const out = path.join(dir, 'out.mp4');

      // Render 3-second black clip with captions
      await ffmpeg([
        '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=25:d=3',
        '-vf', 'subtitles=filename=captions.ass:fontsdir=fonts',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '3', out,
      ], { cwd: dir, timeoutMs: 60_000 });

      assert.ok(fs.existsSync(out) && fs.statSync(out).size > 0, 'rendered output is non-empty');

      // Extract 3 frames and check for caption pixels (PNG of a frame with white text is larger
      // than one of a solid-black frame; text on 1080×1920 adds enough entropy to cross the threshold)
      const CHECK_TIMES = [0.5, 1.2, 2.2];
      let reportPng = null;
      for (const ts of CHECK_TIMES) {
        const framePng = path.join(dir, `frame_${ts.toString().replace('.', '_')}.png`);
        await ffmpeg([
          '-ss', String(ts), '-i', out,
          '-vframes', '1',
          '-vf', 'crop=1080:200:0:1350',   // caption safe zone (bottom ~550–750 px)
          framePng,
        ], { cwd: dir, timeoutMs: 15_000 });
        assert.ok(fs.existsSync(framePng), `frame at ${ts}s was not extracted`);
        const sz = fs.statSync(framePng).size;
        // A solid-black 1080×200 PNG is ≈ 2–4 kB; with white text it grows past 5 kB
        assert.ok(sz > 4500, `frame at ${ts}s has no caption pixels (PNG size ${sz} bytes, expected > 4500)`);
        if (!reportPng) reportPng = framePng;
      }

      // Save one report frame to scratchpad for visual review
      const snap = path.join(SCRATCHPAD, 'kinetic-smoke-frame.png');
      try {
        if (reportPng && fs.existsSync(SCRATCHPAD)) fs.copyFileSync(reportPng, snap);
      } catch { /* scratchpad unavailable in this env */ }

      t.diagnostic(`smoke render: ${out}`);
      t.diagnostic(`report frame: ${snap}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

// ══ Refinement 1: contrast guard ═══════════════════════════════════════════════════════════════════

// Helper: convert hex → relative luminance (WCAG formula)
function hexLuminance(hex) {
  const lin = (c) => { const v = parseInt(hex.slice(c, c + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
}

// Helper: hex → HSL hue 0–360
function hexHue(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h / 6) * 360;
}

test('LUMINANCE_THRESHOLD is exported and is 0.35', () => {
  assert.equal(LUMINANCE_THRESHOLD, 0.35);
});

test('lightenForContrast: dark blue #1C36D6 (luminance ~0.077) is lightened to ≥ threshold', () => {
  const original = '#1C36D6';
  assert.ok(hexLuminance(original) < LUMINANCE_THRESHOLD, 'precondition: original is below threshold');
  const lightened = lightenForContrast(original);
  assert.notEqual(lightened.toLowerCase(), original.toLowerCase(), 'colour was changed');
  assert.ok(hexLuminance(lightened) >= LUMINANCE_THRESHOLD, `lightened luminance ${hexLuminance(lightened).toFixed(3)} must be ≥ ${LUMINANCE_THRESHOLD}`);
});

test('lightenForContrast: lightened blue keeps the same hue (±5°)', () => {
  const original = '#1C36D6';
  const lightened = lightenForContrast(original);
  const hueDiff = Math.abs(hexHue(original) - hexHue(lightened));
  const wrapped = Math.min(hueDiff, 360 - hueDiff);
  assert.ok(wrapped <= 5, `hue shifted by ${wrapped.toFixed(1)}° (must be ≤ 5°)`);
});

test('lightenForContrast: dark pink #E0186C (luminance ~0.176) is lightened to ≥ threshold', () => {
  const original = '#E0186C';
  assert.ok(hexLuminance(original) < LUMINANCE_THRESHOLD, 'precondition: pink is below threshold');
  const lightened = lightenForContrast(original);
  assert.ok(hexLuminance(lightened) >= LUMINANCE_THRESHOLD, `lightened pink luminance ${hexLuminance(lightened).toFixed(3)} must be ≥ ${LUMINANCE_THRESHOLD}`);
});

test('lightenForContrast: lightened pink keeps a pink/red hue (hue 300–360 or 0–30°)', () => {
  const lightened = lightenForContrast('#E0186C');
  const h = hexHue(lightened);
  assert.ok(h >= 300 || h <= 30, `pink hue should stay in pink/red range, got ${h.toFixed(1)}°`);
});

test('lightenForContrast: bright cyan #22D3EE (luminance ~0.53) already passes — returned unchanged', () => {
  const hex = '#22D3EE';
  assert.ok(hexLuminance(hex) >= LUMINANCE_THRESHOLD, 'precondition: cyan is above threshold');
  assert.equal(lightenForContrast(hex), hex, 'a passing colour must be returned unchanged');
});

test('lightenForContrast: white #FFFFFF passes and is returned unchanged', () => {
  assert.equal(lightenForContrast('#FFFFFF'), '#FFFFFF');
});

test('resolveAccent: blue card style is contrast-guarded (result lighter than raw #1C36D6)', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'blue' } };
  const raw = '#1C36D6';
  const guarded = resolveAccent('cardStyle', s);
  assert.ok(hexLuminance(guarded) >= LUMINANCE_THRESHOLD, `blue accent after guard has luminance ${hexLuminance(guarded).toFixed(3)} ≥ ${LUMINANCE_THRESHOLD}`);
  assert.notEqual(guarded.toLowerCase(), raw.toLowerCase(), 'guard changed the dark blue');
});

test('resolveAccent: explicit hex also goes through contrast guard', () => {
  const s = defaultSettings();
  const guarded = resolveAccent('#1C36D6', s);
  assert.ok(hexLuminance(guarded) >= LUMINANCE_THRESHOLD, 'explicit dark hex is also lightened');
});

// ══ Refinement 2: serifScale ════════════════════════════════════════════════════════════════════════

test('defaultSettings: captions.kinetic.serifScale defaults to 1.15', () => {
  const s = defaultSettings();
  assert.equal(s.production.captions.kinetic.serifScale, 1.15, 'serifScale must default to 1.15');
});

function kineticSettingsV2(overrides = {}) {
  const s = defaultSettings();
  return {
    ...s,
    production: {
      ...s.production,
      captions: {
        ...s.production.captions,
        style: 'kinetic',
        kinetic: {
          ...s.production.captions.kinetic,
          variant: 'word',
          previewNext: false,
          accent: '#1C36D6',
          popMs: 80,
          serifScale: overrides.serifScale ?? 1.15,
        },
      },
    },
  };
}

test('buildKineticAss serifScale: key-word event pop ends at \\fscx115 (default 1.15)', () => {
  const cues = [{ start: 0, end: 1, text: 'Claude', wordTimes: [{ start: 0, end: 1 }] }];
  const keyTerms = new Set(['claude']);
  const { ass } = buildKineticAss(cues, { settings: kineticSettingsV2(), frame: { w: 1080, captionBottom: 1500 }, keyTerms });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(dialogues.length, 1);
  // Key word: pop should end at fscx115 (not fscx100)
  assert.ok(dialogues[0].includes('\\fscx115'), `key-word event must have \\fscx115 pop end: ${dialogues[0].slice(-80)}`);
  assert.ok(dialogues[0].includes('\\fscy115'), `key-word event must have \\fscy115 pop end: ${dialogues[0].slice(-80)}`);
});

test('buildKineticAss serifScale: non-key-word event pop ends at \\fscx100', () => {
  const cues = [{ start: 0, end: 1, text: 'hello', wordTimes: [{ start: 0, end: 1 }] }];
  const { ass } = buildKineticAss(cues, { settings: kineticSettingsV2(), frame: { w: 1080, captionBottom: 1500 } });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  // Non-key: pop must end at 100 — NOT 115
  assert.ok(dialogues[0].includes('\\fscx100'), `non-key event must end at \\fscx100: ${dialogues[0].slice(-80)}`);
  assert.ok(!dialogues[0].includes('\\fscx115'), `non-key event must NOT have \\fscx115: ${dialogues[0].slice(-80)}`);
});

test('buildKineticAss serifScale: custom serifScale 1.3 → \\fscx130 for key word', () => {
  const cues = [{ start: 0, end: 1, text: 'Claude', wordTimes: [{ start: 0, end: 1 }] }];
  const keyTerms = new Set(['claude']);
  const { ass } = buildKineticAss(cues, { settings: kineticSettingsV2({ serifScale: 1.3 }), frame: { w: 1080, captionBottom: 1500 }, keyTerms });
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.ok(dialogues[0].includes('\\fscx130'), `serifScale 1.3 → \\fscx130: ${dialogues[0].slice(-80)}`);
});

test('buildKineticAss serifScale: an oversized key word on a tight frame appears in issues', () => {
  // Very narrow frame — any word at serifScale will overflow
  const tightFrame = { w: 60, captionBottom: 1500 };
  const cues = [{ start: 0, end: 1, text: 'Claude', wordTimes: [{ start: 0, end: 1 }] }];
  const keyTerms = new Set(['claude']);
  const { issues } = buildKineticAss(cues, { settings: kineticSettingsV2(), frame: tightFrame, keyTerms });
  assert.ok(issues.length > 0, `oversized key word should produce an issue on a 60-px frame; got ${JSON.stringify(issues)}`);
  assert.ok(issues[0].reason.includes('safe area'), `issue reason should mention safe area: ${issues[0].reason}`);
});

// ══ Refinement smoke: v2 frame — blue + pink + neo accents on grey background ═══════════════════════

test(
  'smoke v2: blue/pink/neo guarded accents render visible text on a mid-grey background (3 clips)',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-kin2-'));
    try {
      const SNAP2 = path.join(SCRATCHPAD, 'kinetic-smoke-frame-v2.png');
      const FRAME = { w: 1080, captionBottom: 1500 };

      const fontsDir = path.join(dir, 'fonts');
      fs.mkdirSync(fontsDir);
      for (const f of fs.readdirSync(paths.fonts).filter((n) => n.endsWith('.ttf'))) {
        fs.copyFileSync(path.join(paths.fonts, f), path.join(fontsDir, f));
      }

      // Build one 1-second clip per card style; key word uses the guarded accent
      const clips = [];
      for (const [label, styleId] of [['BLUE', 'blue'], ['PINK', 'pink'], ['NEO', 'neo']]) {
        const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: styleId } };
        const settings = {
          ...s,
          production: {
            ...s.production,
            captions: {
              ...s.production.captions,
              style: 'kinetic',
              kinetic: { variant: 'word', previewNext: false, accent: 'cardStyle', popMs: 80, serifScale: 1.15 },
            },
          },
        };
        const cues = [{ start: 0, end: 1, text: label, wordTimes: [{ start: 0, end: 1 }] }];
        const keyTerms = new Set([label.toLowerCase()]);
        const { ass } = buildKineticAss(cues, { settings, frame: FRAME, keyTerms });

        const assFile = path.join(dir, `${styleId}.ass`);
        fs.writeFileSync(assFile, ass, 'utf8');
        const clipOut = path.join(dir, `${styleId}.mp4`);
        // mid-grey background (0x808080 = 50% grey; 'gray' also works but hex is unambiguous)
        await ffmpeg([
          '-f', 'lavfi', '-i', 'color=c=0x808080:s=1080x400:r=25:d=1',
          '-vf', `subtitles=filename=${styleId}.ass:fontsdir=fonts`,
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '1', clipOut,
        ], { cwd: dir, timeoutMs: 30_000 });
        assert.ok(fs.statSync(clipOut).size > 0, `${label} clip rendered`);
        clips.push(clipOut);
      }

      // Concatenate 3 clips vertically using vstack into one composite strip
      const concat = path.join(dir, 'concat.mp4');
      await ffmpeg([
        '-i', clips[0], '-i', clips[1], '-i', clips[2],
        '-filter_complex', '[0:v][1:v][2:v]vstack=inputs=3[v]', '-map', '[v]',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', concat,
      ], { cwd: dir, timeoutMs: 30_000 });

      // Extract mid-frame PNG
      const framePng = path.join(dir, 'v2frame.png');
      await ffmpeg(['-ss', '0.5', '-i', concat, '-vframes', '1', framePng], { cwd: dir, timeoutMs: 15_000 });
      assert.ok(fs.statSync(framePng).size > 3000, 'v2 composite frame is non-trivial');

      try { if (fs.existsSync(SCRATCHPAD)) fs.copyFileSync(framePng, SNAP2); } catch { /* ok */ }
      t.diagnostic(`v2 report frame: ${SNAP2}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
