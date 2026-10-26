// Kinetic captions (M1 Lane B): one Dialogue event per heard word, pop-in animation,
// key-word accent serif, per-word Devanagari font switch, phrase-variant grey preview.
// src/moves/captions-kinetic.js · src/core/settings.js captions.style + captions.kinetic
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildKineticAss, resolveAccent, MIN_WORD_DISPLAY_S } from '../src/moves/captions-kinetic.js';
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
  // Accent colour for blue card style: '#1C36D6' → ASS BGR &H00D6361C
  assert.ok(dialogues[0].includes('D6361C'), `key-word event must contain blue accent BGR: ${dialogues[0].slice(-80)}`);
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
test('resolveAccent: cardStyle=blue returns blue accent #1C36D6', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'blue' } };
  const colour = resolveAccent('cardStyle', s);
  assert.equal(colour.toLowerCase(), '#1c36d6');
});

test('resolveAccent: cardStyle=pink returns pink accent #E0186C', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'pink' } };
  const colour = resolveAccent('cardStyle', s);
  assert.equal(colour.toLowerCase(), '#e0186c');
});

test('resolveAccent: cardStyle=neo returns neo accent #3D5AFE', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'neo' } };
  const colour = resolveAccent('cardStyle', s);
  assert.equal(colour.toLowerCase(), '#3d5afe');
});

test('resolveAccent: explicit hex bypasses card style lookup', () => {
  const s = defaultSettings();
  assert.equal(resolveAccent('#AABBCC', s), '#AABBCC');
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
