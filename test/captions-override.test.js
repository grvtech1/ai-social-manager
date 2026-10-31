// Slice 4: captionOverride — per-cue time + text edits.
//
// Hard rules under test:
//   1. No override → byte-identical ASS output (editedCaptionCues returns same reference).
//   2. Override applies via editedCaptionCues → buildAss AND buildKineticAss automatically.
//   3. Face-guard QC reads placements from overridden cues (assResult.placements from buildAss).
//   4. Validation: endMs > startMs, no time overlap between overrides, no raw newlines in text.
//   5. 0 renders queued during a cue-edit gesture (commandEditorDraft never enqueues jobs).
//
// Gap tests (coordinator round 2):
//   G2. ASS escaping: { } and \ are sanitised using assEscape before the cue is passed to buildAss.
//   G3. Validation: min length (≥ MIN_CUE), neighbour overlap / duration at COMMAND time (Hinglish
//       errors); render-time safety net skips bad overrides instead of failing the render.
//   G4. Live-DB acceptance: scripts/acceptance/caption-override-live.mjs (run by hand, not in suite).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { defaultSettings, freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft } from '../src/content/edit-drafts.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { applyCaptionOverride, buildAss, assEscape, MIN_CUE } from '../src/media/captions.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';
import { editedCaptionCues } from '../src/media/edit-settings.js';
import { editorCaptions } from '../src/content/editor-preview.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';

// ── fixtures ──────────────────────────────────────────────────────────────────

function fixture() {
  const db = freshDb('caption-override');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Override fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0],
    id: `s${i + 1}`,
    role,
    narration: `Point ${i + 1} is here. The second sentence is complete.`,
    claimIds: [],
    beats: [],
    delivery: undefined,
  }));
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, version };
}

/** Fixture with editSettings.captions.cues so editorCaptions (called by commandContext) returns real cues. */
function fixtureWithCues(customCues) {
  const db = freshDb('caption-override-cues');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Override cue fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `s${i + 1}`, role,
    narration: `Point ${i + 1} is here. The second sentence is complete.`,
    claimIds: [], beats: [], delivery: undefined,
  }));
  const pkg = {
    ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 },
    editSettings: { captions: { cues: customCues } },
  };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, version };
}

// ── unit: applyCaptionOverride ────────────────────────────────────────────────

test('applyCaptionOverride — no overrides returns the same array reference (byte-identical guarantee)', () => {
  const cues = [{ start: 0, end: 2, text: 'Hello' }, { start: 2, end: 4, text: 'World' }];
  assert.strictEqual(applyCaptionOverride(cues, null), cues, 'null overrides → same ref');
  assert.strictEqual(applyCaptionOverride(cues, []), cues, 'empty array → same ref');
  assert.strictEqual(applyCaptionOverride(cues, undefined), cues, 'undefined → same ref');
});

test('applyCaptionOverride — override cue 2 replaces start, end and text; others untouched', () => {
  const cues = [
    { start: 0, end: 2, text: 'First cue', wordTimes: [{ start: 0, end: 1 }, { start: 1, end: 2 }] },
    { start: 2, end: 5, text: 'Second cue' },
    { start: 5, end: 9, text: 'Third cue' },
  ];
  // anchorText = normalizeAnchor('Third cue'); anchorStartMs = 5000
  const overrides = [{ cueIndex: 2, startMs: 5200, endMs: 8800, text: 'Replaced third', anchorText: 'third cue', anchorStartMs: 5000 }];
  const result = applyCaptionOverride(cues, overrides);

  assert.equal(result.length, 3);
  assert.strictEqual(result[0], cues[0], 'cue 0 is same reference (not cloned)');
  assert.strictEqual(result[1], cues[1], 'cue 1 is same reference');
  assert.equal(result[2].start, 5.2, 'startMs converted to seconds');
  assert.equal(result[2].end, 8.8, 'endMs converted to seconds');
  assert.equal(result[2].text, 'Replaced third');

  // Original must not be mutated (immutability rule)
  assert.equal(cues[2].text, 'Third cue');
  assert.equal(cues[2].start, 5);
});

test('applyCaptionOverride — out-of-range cueIndex is silently ignored', () => {
  const cues = [{ start: 0, end: 2, text: 'Only cue' }];
  const overrides = [{ cueIndex: 99, startMs: 0, endMs: 1000, text: 'Ghost' }];
  const result = applyCaptionOverride(cues, overrides);
  assert.equal(result.length, 1);
  assert.equal(result[0].text, 'Only cue', 'out-of-range index has no effect');
});

test('applyCaptionOverride — newlines in override text become spaces (ASS safety)', () => {
  const cues = [{ start: 0, end: 2, text: 'Original' }];
  // anchorText = normalizeAnchor('Original') = 'original'; anchorStartMs = 0
  const overrides = [{ cueIndex: 0, startMs: 0, endMs: 2000, text: 'Line one\nLine two\r\nLine three', anchorText: 'original', anchorStartMs: 0 }];
  const result = applyCaptionOverride(cues, overrides);
  assert.ok(!result[0].text.includes('\n'), 'no raw LF in result');
  assert.ok(!result[0].text.includes('\r'), 'no raw CR in result');
  assert.equal(result[0].text, 'Line one Line two  Line three'.replace(/\s+/g, ' ').trim());
});

test('applyCaptionOverride — multiple overrides apply independently', () => {
  const cues = [
    { start: 0, end: 2, text: 'A' },
    { start: 2, end: 4, text: 'B' },
    { start: 4, end: 6, text: 'C' },
  ];
  // anchorText = normalizeAnchor of source cue text; anchorStartMs = source start in ms
  const overrides = [
    { cueIndex: 0, startMs: 100, endMs: 1900, text: 'A-new', anchorText: 'a', anchorStartMs: 0 },
    { cueIndex: 2, startMs: 4100, endMs: 5900, text: 'C-new', anchorText: 'c', anchorStartMs: 4000 },
  ];
  const result = applyCaptionOverride(cues, overrides);
  assert.equal(result[0].text, 'A-new');
  assert.strictEqual(result[1], cues[1], 'B unchanged');
  assert.equal(result[2].text, 'C-new');
});

// ── unit: editedCaptionCues with captionOverride ──────────────────────────────

test('editedCaptionCues — no captionOverride returns original cues unchanged', () => {
  const cues = [{ start: 0, end: 2, text: 'Hi' }];
  assert.strictEqual(editedCaptionCues(cues, {}, 10), cues);
  assert.strictEqual(editedCaptionCues(cues, { editSettings: {} }, 10), cues);
  assert.strictEqual(editedCaptionCues(cues, { editSettings: { captionOverride: [] } }, 10), cues);
});

test('editedCaptionCues — captionOverride applied to computed cues by index', () => {
  const cues = [
    { start: 0, end: 2, text: 'Intro' },
    { start: 2, end: 5, text: 'Body' },
    { start: 5, end: 8, text: 'Outro' },
  ];
  const pkg = {
    editSettings: {
      // anchorText = normalizeAnchor('Body') = 'body'; anchorStartMs = 2000
      captionOverride: [{ cueIndex: 1, startMs: 2200, endMs: 4800, text: 'Body edited', anchorText: 'body', anchorStartMs: 2000 }],
    },
  };
  const result = editedCaptionCues(cues, pkg, 10);
  assert.equal(result[0].text, 'Intro');
  assert.equal(result[1].text, 'Body edited');
  assert.equal(result[1].start, 2.2);
  assert.equal(result[1].end, 4.8);
  assert.equal(result[2].text, 'Outro');
  // Original not mutated
  assert.equal(cues[1].text, 'Body');
});

test('editedCaptionCues — customCues (captions.set) combined with captionOverride', () => {
  // captionOverride applied on top of custom cues
  const computed = [{ start: 0, end: 10, text: 'All computed' }];
  const pkg = {
    editSettings: {
      captions: {
        cues: [
          { start: 0, end: 2, text: 'Custom A' },
          { start: 2, end: 5, text: 'Custom B' },
        ],
      },
      // anchorText = normalizeAnchor('Custom A') = 'custom a'; anchorStartMs = 0
      captionOverride: [{ cueIndex: 0, startMs: 200, endMs: 1800, text: 'Override A', anchorText: 'custom a', anchorStartMs: 0 }],
    },
  };
  const result = editedCaptionCues(computed, pkg, 10);
  assert.equal(result[0].text, 'Override A');
  assert.equal(result[0].start, 0.2);
  assert.equal(result[1].text, 'Custom B');
});

// ── unit: buildAss — byte-identical without override ─────────────────────────

test('buildAss — no captionOverride path produces byte-identical output to baseline', () => {
  const settings = defaultSettings();
  settings.production.captions.highlightWord = false;
  const frame = { w: 900, captionBottom: 1500 };
  const cues = [
    { start: 0, end: 2.5, text: 'Aaj hum sikhenge' },
    { start: 2.5, end: 5, text: 'ek important concept' },
  ];

  // Baseline: called with the cues directly
  const baseline = buildAss(cues, { settings, frame }).ass;

  // With no override: editedCaptionCues returns the same ref → same output
  const effectiveCues = editedCaptionCues(cues, {}, 10);
  assert.strictEqual(effectiveCues, cues, 'same cue reference when no override');
  const result = buildAss(effectiveCues, { settings, frame }).ass;
  assert.equal(result, baseline, 'byte-identical ASS when no captionOverride');
});

// ── unit: buildAss — override applied ────────────────────────────────────────

test('buildAss — override changes the cue event lines (before/after)', () => {
  const settings = defaultSettings();
  settings.production.captions.highlightWord = false;
  const frame = { w: 900, captionBottom: 1500 };
  const cues = [
    { start: 0, end: 3, text: 'Original start' },
    { start: 3, end: 7, text: 'Original end' },
  ];

  const baseline = buildAss(cues, { settings, frame });
  const baselineEvents = baseline.ass.split('\n').filter(l => l.startsWith('Dialogue:'));

  // Override cue 1: shorten endMs by 200ms (7000 → 6800)
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 1, startMs: 3000, endMs: 6800, text: 'Original end' }] } };
  const overriddenCues = editedCaptionCues(cues, pkg, 10);
  const result = buildAss(overriddenCues, { settings, frame });
  const resultEvents = result.ass.split('\n').filter(l => l.startsWith('Dialogue:'));

  // Before: end is 0:00:07.00
  assert.ok(baselineEvents.some(l => l.includes('0:00:07.00')), 'baseline has 7.00s end');
  // After: end is 0:00:06.80
  assert.ok(resultEvents.some(l => l.includes('0:00:06.80')), 'override shortens to 6.80s');
  assert.ok(!resultEvents.some(l => l.includes('0:00:07.00')), 'old end time gone after override');
});

// ── unit: buildKineticAss — same override path ───────────────────────────────

test('buildKineticAss — captionOverride applied via editedCaptionCues before call', () => {
  const settings = defaultSettings();
  settings.production.captions.kinetic = { variant: 'word', popMs: 120 };
  const frame = { w: 900, captionBottom: 1500 };
  const cues = [
    { start: 0, end: 3, text: 'Hello world', wordTimes: [{ start: 0, end: 1.5 }, { start: 1.5, end: 3 }] },
  ];

  const baseCues = editedCaptionCues(cues, {}, 10);
  assert.strictEqual(baseCues, cues);
  const baseAss = buildKineticAss(baseCues, { settings, frame }).ass;

  // Override: change end time
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 0, startMs: 0, endMs: 2500, text: 'Hello world' }] } };
  const overriddenCues = editedCaptionCues(cues, pkg, 10);
  const modifiedAss = buildKineticAss(overriddenCues, { settings, frame }).ass;

  assert.notEqual(modifiedAss, baseAss, 'ASS differs after override');
  // Original end 3.00 → overridden 2.50
  assert.ok(modifiedAss.includes('0:00:02.50'), 'overridden end time in kinetic ASS');
  assert.ok(!modifiedAss.includes('0:00:03.00'), 'old end time absent from kinetic ASS');
});

// ── face-guard: placements from overridden cues ──────────────────────────────

test('buildAss placements reflect overridden cue timing for face-guard QC', () => {
  const settings = defaultSettings();
  settings.production.captions.highlightWord = false;
  const frame = { w: 900, captionBottom: 1500, faceBottom: 900, faceTop: 200 };
  const cues = [
    { start: 0, end: 3, text: 'Face test', faceBottom: 900, faceTop: 200 },
    { start: 3, end: 6, text: 'After face', faceBottom: 900, faceTop: 200 },
  ];
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 0, startMs: 500, endMs: 2500, text: 'Face test' }] } };
  const overriddenCues = editedCaptionCues(cues, pkg, 10);

  const result = buildAss(overriddenCues, { settings, frame });
  assert.ok(Array.isArray(result.placements), 'placements array present');
  assert.equal(result.placements.length, 2, '2 placement entries for 2 cues');
  // placements[0] corresponds to the overridden cue — same placement structure
  assert.ok(Number.isFinite(result.placements[0].bottom), 'placement has valid bottom');
  assert.ok(Number.isFinite(result.placements[0].height), 'placement has valid height');
});

// ── integration: caption.override editor command ─────────────────────────────

test('caption.override command stores override in editSettings.captionOverride', () => {
  // cueIndex=3: prev=cues[2].end=3.5 < 4.0; no cues[4] → neighbour checks pass
  const { db, item } = fixtureWithCues([
    { start: 0, end: 1, text: 'A' },
    { start: 1.5, end: 2.5, text: 'B' },
    { start: 3, end: 3.5, text: 'C' },
    { start: 4.5, end: 6.5, text: 'D' },
  ]);
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, {
    type: 'caption.override',
    cueIndex: 3,
    startMs: 4000,
    endMs: 7000,
    text: 'Edited caption text',
  });
  const overrides = d.project.package.editSettings?.captionOverride;
  assert.ok(Array.isArray(overrides), 'captionOverride array created');
  assert.equal(overrides.length, 1);
  assert.equal(overrides[0].cueIndex, 3);
  assert.equal(overrides[0].startMs, 4000);
  assert.equal(overrides[0].endMs, 7000);
  assert.equal(overrides[0].text, 'Edited caption text');
});

test('caption.override command — same cueIndex replaces previous override (idempotent)', () => {
  // cueIndex=2: prev=cues[1].end=2.0; no cues[3] → both overrides (2000-4000 and 2100-3900) pass checks
  const { db, item } = fixtureWithCues([
    { start: 0, end: 1, text: 'A' },
    { start: 1.5, end: 2.0, text: 'B' },
    { start: 2.5, end: 3.5, text: 'C' },
  ]);
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 2, startMs: 2000, endMs: 4000, text: 'First' });
  d = commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 2, startMs: 2100, endMs: 3900, text: 'Second' });
  const overrides = d.project.package.editSettings.captionOverride;
  assert.equal(overrides.length, 1, 'only one override per cueIndex');
  assert.equal(overrides[0].text, 'Second');
  assert.equal(overrides[0].startMs, 2100);
});

test('caption.override command — undo removes the override, redo restores it', () => {
  // cueIndex=0: no prev; cues[1].start=2.5 > 2.0 → endMs=2000 passes next check
  const { db, item } = fixtureWithCues([
    { start: 0, end: 1, text: 'A' },
    { start: 2.5, end: 4, text: 'B' },
  ]);
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 0, startMs: 100, endMs: 2000, text: 'New text' });
  assert.ok(d.project.package.editSettings?.captionOverride?.length > 0, 'override stored');

  d = undoEditorDraft(db, item.id, d.rev);
  assert.equal(d.project.package.editSettings?.captionOverride, undefined, 'override absent after undo');

  // redo
  d = redoEditorDraft(db, item.id, d.rev);
  assert.equal(d.project.package.editSettings?.captionOverride?.length, 1, 'override restored after redo');
});

test('caption.override command — endMs <= startMs is rejected with clear error', () => {
  const { db, item } = fixture();
  const d = getEditorDraft(db, item.id);
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 0, startMs: 3000, endMs: 2000, text: 'Bad times' }),
    (err) => { assert.match(err.message, /invalid|end.*after.*start|must end after/i); return true; },
    'endMs <= startMs rejected'
  );
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 0, startMs: 3000, endMs: 3000, text: 'Equal times' }),
    /invalid|end.*after.*start|must end after/i,
    'endMs === startMs rejected'
  );
});

test('caption.override command — overlapping time ranges with existing override rejected', () => {
  // cueIndex=0: no prev; cues[1].start=3.5 > 3.0 → endMs=3000 passes next-cue check
  // cueIndex=1: prev=cues[0].end=0.9 < 2.0; no cues[2] → neighbour checks pass individually
  // BUT sorted overrides [1000,3000] and [2000,4000] → 2000<3000 → TIME OVERLAP → rejected
  const { db, item } = fixtureWithCues([
    { start: 0, end: 0.9, text: 'A' },
    { start: 3.5, end: 5, text: 'B' },
  ]);
  let d = getEditorDraft(db, item.id);
  // cueIndex 0: 1000–3000ms
  d = commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 0, startMs: 1000, endMs: 3000, text: 'First' });
  // cueIndex 1: 2000–4000ms — overlaps with cueIndex 0 in time
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 1, startMs: 2000, endMs: 4000, text: 'Overlapping' }),
    /overlap|invalid/i,
    'overlapping time ranges rejected'
  );
});

test('0 renders queued during caption.override gesture', () => {
  // cueIndex=0: no prev; cues[1].start=3.0 > 2.5 → endMs=2500 passes next-cue check
  const { db, item } = fixtureWithCues([
    { start: 0, end: 1, text: 'A' },
    { start: 3, end: 5, text: 'B' },
  ]);
  let d = getEditorDraft(db, item.id);
  d = commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 0, startMs: 0, endMs: 2500, text: 'Gesture text' });
  const jobCount = db.get('SELECT COUNT(*) AS n FROM jobs').n;
  assert.equal(jobCount, 0, '0 render jobs queued during gesture');
});

// ── acceptance: before / after event lines ───────────────────────────────────

test('acceptance — edit cue 3 endMs −200ms → ASS event ends 200ms earlier', () => {
  const settings = defaultSettings();
  settings.production.captions.highlightWord = false;
  const frame = { w: 900, captionBottom: 1500 };

  // Simulate 5 caption cues as would be produced for a video
  const cues = [
    { start: 0,   end: 2.1,  text: 'Namaskar dosto' },
    { start: 2.1, end: 4.5,  text: 'aaj ki baat karte hain' },
    { start: 4.5, end: 6.0,  text: 'pehle ye samjho' },
    { start: 6.0, end: 9.4,  text: 'yahan ek important step hai' },  // ← cue index 3
    { start: 9.4, end: 11.8, text: 'aur ye result dekho' },
  ];

  // BEFORE: build without override
  const beforeAss = buildAss(cues, { settings, frame }).ass;
  const beforeEvents = beforeAss.split('\n').filter(l => l.startsWith('Dialogue:'));
  // "yahan ek important\Nstep hai" wraps — search by the start time 0:00:06.00 of cue 3
  const beforeCue3 = beforeEvents.find(l => l.startsWith('Dialogue: 0,0:00:06.00'));
  assert.ok(beforeCue3, 'cue 3 present in baseline ASS');
  assert.ok(beforeCue3.includes('0:00:09.40'), 'cue 3 ends at 9.40s before override');
  // Show the before event line for acceptance evidence
  console.log('BEFORE cue 3:', beforeCue3);

  // AFTER: apply −200ms to endMs of cue 3 (9400ms → 9200ms)
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 3, startMs: 6000, endMs: 9200, text: 'yahan ek important step hai' }] } };
  const overriddenCues = editedCaptionCues(cues, pkg, 15);
  const afterAss = buildAss(overriddenCues, { settings, frame }).ass;
  const afterEvents = afterAss.split('\n').filter(l => l.startsWith('Dialogue:'));
  const afterCue3 = afterEvents.find(l => l.startsWith('Dialogue: 0,0:00:06.00'));
  assert.ok(afterCue3, 'cue 3 present in modified ASS');
  assert.ok(afterCue3.includes('0:00:09.20'), 'cue 3 now ends at 9.20s (−200ms)');
  assert.ok(!afterCue3.includes('0:00:09.40'), 'old end time absent');
  console.log('AFTER  cue 3:', afterCue3);
});

// ── G2: ASS escaping ─────────────────────────────────────────────────────────

test('G2: applyCaptionOverride — strips { } and replaces \\ with fullwidth ＼ (assEscape reused)', () => {
  const cues = [
    { start: 0, end: 3, text: 'Original A' },
    { start: 3, end: 6, text: 'Original B' },
  ];

  // a{\fs200}b — { and } start/close an ASS override tag; the backslash starts the tag name
  // JS string 'a{\\fs200}b' = actual characters a { \ f s 2 0 0 } b
  // anchorText = normalizeAnchor('Original A') = 'original a'
  const r1 = applyCaptionOverride(cues, [{ cueIndex: 0, startMs: 0, endMs: 3000, text: 'a{\\fs200}b', anchorText: 'original a', anchorStartMs: 0 }]);
  assert.ok(!r1[0].text.includes('{'), '{ stripped to prevent ASS tag injection');
  assert.ok(!r1[0].text.includes('}'), '} stripped');
  assert.ok(!r1[0].text.includes('\\'), 'ASCII backslash replaced');
  // assEscape replaces \ with ＼ (U+FF3C fullwidth reverse solidus) then strips { }
  assert.equal(r1[0].text, assEscape('a{\\fs200}b'), 'result matches assEscape applied directly');

  // x\Ny — \N is the ASS hard newline tag; must not survive
  // JS string 'x\\Ny' = actual characters x \ N y
  // anchorText = normalizeAnchor('Original B') = 'original b'
  const r2 = applyCaptionOverride(cues, [{ cueIndex: 1, startMs: 3000, endMs: 6000, text: 'x\\Ny', anchorText: 'original b', anchorStartMs: 3000 }]);
  assert.ok(!r2[1].text.includes('\\'), 'backslash in \\N replaced (prevents ASS newline injection)');
  assert.equal(r2[1].text, assEscape('x\\Ny'), 'result matches assEscape applied directly');
});

test('G2: buildAss event uses the pre-escaped text — { } and \\ cannot appear in Dialogue lines', () => {
  const settings = defaultSettings();
  settings.production.captions.highlightWord = false;
  const frame = { w: 900, captionBottom: 1500 };
  const cues = [{ start: 0, end: 3, text: 'Safe text' }];

  const pkg = { editSettings: { captionOverride: [{ cueIndex: 0, startMs: 0, endMs: 3000, text: 'Hack{\\an8}attempt' }] } };
  const overriddenCues = editedCaptionCues(cues, pkg, 10);
  const result = buildAss(overriddenCues, { settings, frame }).ass;
  const events = result.split('\n').filter(l => l.startsWith('Dialogue:'));

  assert.ok(!events.some(l => l.includes('{\\an8}')), 'ASS override tag injection blocked');
  assert.ok(!events.some(l => l.includes('\\')), 'no raw backslash in Dialogue lines');
});

// ── G3: Validation — minimum length, video duration, neighbour overlap ────────

test('G3: caption.override command — shorter than MIN_CUE (0.8 s = 800 ms) rejected', () => {
  // Use fixtureWithCues so the 'doesNotThrow' path (exactly 800ms) is not blocked by the
  // no-render guard (Gap 2) — the MIN_CUE check fires before captionSource for the throws case.
  // cueIndex=0: no prev; cues[1].start=1.0 > 0.8 → endMs=800 passes next-cue check
  const { db, item } = fixtureWithCues([
    { start: 0, end: 0.5, text: 'A' },
    { start: 1.0, end: 2.0, text: 'B' },
  ]);
  const d = getEditorDraft(db, item.id);
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, { type: 'caption.override', cueIndex: 0, startMs: 0, endMs: 500, text: 'Too short' }),
    /short|minimum|read|MIN_CUE|0\.8/i,
    'caption shorter than MIN_CUE (800ms) rejected'
  );
  // Exactly MIN_CUE: 800ms is allowed
  const d2 = getEditorDraft(db, item.id);
  assert.doesNotThrow(() => commandEditorDraft(db, item.id, d2.rev, { type: 'caption.override', cueIndex: 0, startMs: 0, endMs: 800, text: 'Exactly MIN_CUE' }));
});

// Render-time safety net: bad overrides are now SKIPPED (not thrown) so the render succeeds.
test('G3: editedCaptionCues safety net — out-of-video override silently skipped', () => {
  const cues = [{ start: 0, end: 2, text: 'Cue A' }];
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 0, startMs: 0, endMs: 15000, text: 'Beyond duration' }] } };
  let result;
  assert.doesNotThrow(() => { result = editedCaptionCues(cues, pkg, 10); }, 'bad override does not throw at render time');
  // The bad override is skipped → original cue is returned unchanged
  assert.strictEqual(result, cues, 'same cue array returned when bad override is filtered out');
});

test('G3: editedCaptionCues safety net — prev-overlap override silently skipped', () => {
  const cues = [
    { start: 0,   end: 2.0, text: 'First' },
    { start: 2.0, end: 5.0, text: 'Second' },
    { start: 5.0, end: 8.0, text: 'Third' },
  ];
  // Override cue 1: start before cue 0 ends — invalid
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 1, startMs: 1500, endMs: 4000, text: 'Overlaps prev' }] } };
  let result;
  assert.doesNotThrow(() => { result = editedCaptionCues(cues, pkg, 10); });
  // Bad override skipped → cue 1 unchanged
  assert.equal(result[1].text, 'Second', 'bad override silently skipped — original cue text preserved');
  assert.equal(result[1].start, 2.0, 'bad override silently skipped — original cue start preserved');
});

test('G3: editedCaptionCues safety net — next-overlap override silently skipped', () => {
  const cues = [
    { start: 0,   end: 2.0, text: 'First' },
    { start: 2.0, end: 5.0, text: 'Second' },
    { start: 5.0, end: 8.0, text: 'Third' },
  ];
  // Override cue 1: end extends into cue 2's territory — invalid
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 1, startMs: 2000, endMs: 6000, text: 'Overlaps next' }] } };
  let result;
  assert.doesNotThrow(() => { result = editedCaptionCues(cues, pkg, 10); });
  assert.equal(result[1].text, 'Second', 'bad override silently skipped');
});

// Command-time rejection (neighbour overlap + duration). Uses applyEditorCommand directly
// so no render is needed in the DB — context.{cues,duration} is passed explicitly.
test('G3: applyEditorCommand — prev-cue overlap rejected at command time (Hinglish error)', () => {
  const { db, item } = fixture();
  const project = getEditorDraft(db, item.id).project;
  const cues = [
    { start: 0.5, end: 2.0, text: 'First' },
    { start: 2.5, end: 5.0, text: 'Second' },
    { start: 5.5, end: 8.0, text: 'Third' },
  ];
  assert.throws(
    () => applyEditorCommand(project, {
      type: 'caption.override', cueIndex: 1,
      startMs: 1800,   // < cue[0].end (2000 ms) → overlap
      endMs: 4500, text: 'Overlaps previous'
    }, { cues, duration: 10 }),
    (err) => { assert.match(err.message, /takra|overlap/i); return true; },
    'Hinglish error when override starts before predecessor ends'
  );
});

test('G3: applyEditorCommand — next-cue overlap rejected at command time (Hinglish error)', () => {
  const { db, item } = fixture();
  const project = getEditorDraft(db, item.id).project;
  const cues = [
    { start: 0.5, end: 2.0, text: 'First' },
    { start: 2.5, end: 5.0, text: 'Second' },
    { start: 5.5, end: 8.0, text: 'Third' },
  ];
  assert.throws(
    () => applyEditorCommand(project, {
      type: 'caption.override', cueIndex: 1,
      startMs: 2500, endMs: 5800,  // > cue[2].start (5500 ms) → overlap
      text: 'Overlaps next'
    }, { cues, duration: 10 }),
    (err) => { assert.match(err.message, /takra|overlap/i); return true; },
    'Hinglish error when override ends after successor starts'
  );
});

test('G3: applyEditorCommand — out-of-video duration rejected at command time', () => {
  const { db, item } = fixture();
  const project = getEditorDraft(db, item.id).project;
  const cues = [{ start: 0, end: 3, text: 'Only cue' }];
  assert.throws(
    () => applyEditorCommand(project, {
      type: 'caption.override', cueIndex: 0,
      startMs: 0, endMs: 15000,   // 15 s, but duration = 10 s
      text: 'Beyond duration'
    }, { cues, duration: 10 }),
    (err) => { assert.match(err.message, /video|duration|aage/i); return true; },
    'override beyond video duration rejected with clear error'
  );
});

test('G3: commandEditorDraft — neighbour overlap rejected via full DB path (cues from editSettings)', () => {
  // fixtureWithCues makes editorCaptions(db, id) return those cues so commandContext supplies them.
  const customCues = [
    { start: 0.5, end: 2.0, text: 'First' },
    { start: 2.5, end: 5.0, text: 'Second' },   // starts at 2500 ms
    { start: 5.5, end: 8.0, text: 'Third' },
  ];
  const { db, item } = fixtureWithCues(customCues);
  const d = getEditorDraft(db, item.id);
  // Override cue 1 ending at 5600 ms — overlaps cue[2].start (5500 ms)
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, {
      type: 'caption.override', cueIndex: 1,
      startMs: 2500, endMs: 5600, text: 'Too long'
    }),
    /takra|overlap/i,
    'full commandEditorDraft path rejects neighbour overlap with Hinglish message'
  );
});

test('G3: editedCaptionCues — valid override that narrows a cue is accepted', () => {
  const cues = [
    { start: 0,   end: 2.0, text: 'First' },
    { start: 2.0, end: 5.0, text: 'Second' },
    { start: 5.0, end: 8.0, text: 'Third' },
  ];
  // anchorText = normalizeAnchor('Second') = 'second'; anchorStartMs = 2000
  const pkg = { editSettings: { captionOverride: [{ cueIndex: 1, startMs: 2100, endMs: 4800, text: 'Narrowed', anchorText: 'second', anchorStartMs: 2000 }] } };
  let result;
  assert.doesNotThrow(() => { result = editedCaptionCues(cues, pkg, 10); });
  assert.equal(result[1].text, 'Narrowed');
  assert.equal(result[1].start, 2.1);
  assert.equal(result[1].end, 4.8);
});

// G4 live-DB acceptance: scripts/acceptance/caption-override-live.mjs (run by hand — not in test suite).

// ── Gap 1 (RED): stale-anchor skip must surface in provided issues array ────────

test('Gap 1: editedCaptionCues — stale anchor populates provided issues array with severity warn (Hinglish)', () => {
  const cues = [
    { start: 0, end: 2, text: 'Current cue A' },
    { start: 2, end: 5, text: 'Current cue B' },
  ];
  // anchorText no longer present in any cue — stale
  const pkg = {
    editSettings: {
      captionOverride: [{
        cueIndex: 0, startMs: 200, endMs: 1800, text: 'Old override text',
        anchorText: 'old source text that no longer exists in narration',
        anchorStartMs: 0,
      }],
    },
  };
  const issues = [];
  const result = editedCaptionCues(cues, pkg, 10, issues);
  assert.strictEqual(result, cues, 'stale override skipped — original cue reference returned');
  assert.equal(issues.length, 1, 'exactly one issue pushed for the stale override');
  assert.equal(issues[0].severity, 'warn');
  assert.match(
    `${issues[0].text ?? ''} ${issues[0].reason ?? ''}`,
    /not applied|script or voice|redo/i,
    'English skip message in issue text or reason',
  );
});

// ── Gap 2 (RED): caption.override must be refused when no render exists ─────────

test('Gap 2: caption.override command — refused with error when no render exists yet', () => {
  // fixture() has no custom cues and no render → editorCaptions returns source:'not-rendered'
  const { db, item } = fixture();
  const d = getEditorDraft(db, item.id);
  assert.throws(
    () => commandEditorDraft(db, item.id, d.rev, {
      type: 'caption.override', cueIndex: 0, startMs: 500, endMs: 2500, text: 'Some caption',
    }),
    (err) => { assert.match(err.message, /render.*first|render.*caption|caption.*render/i); return true; },
    'rejected with error when captionSource is not-rendered',
  );
});

// ── CRITICAL: anchor-based matching ──────────────────────────────────────────

test('CRITICAL: applyCaptionOverride — anchor finds cue at new index after cues are split (index shift)', () => {
  // Before regeneration: 'Second important cue' was at index 1.
  // After regeneration: a new cue inserted at index 1; 'Second important cue' shifted to index 2.
  const recomputedCues = [
    { start: 0, end: 2, text: 'First cue' },
    { start: 2, end: 4, text: 'New inserted cue' },       // index 1 — NOT the overridden cue
    { start: 4, end: 7, text: 'Second important cue' },   // index 2 — was index 1 before regeneration
    { start: 7, end: 10, text: 'Third cue' },
  ];
  // Override was saved when 'Second important cue' was at index 1 (now at index 2).
  const override = {
    cueIndex: 1,
    startMs: 4200,
    endMs: 6800,
    text: 'Second important cue',
    anchorText: 'second important cue',  // normalize('Second important cue')
    anchorStartMs: 2000,                 // original start was 2000 ms
  };

  const result = applyCaptionOverride(recomputedCues, [override]);

  // Must apply at index 2 (anchor text match), NOT at stored cueIndex 1.
  assert.equal(result[2].start, 4.2, 'override applied at matched cue (index 2) — NOT at stored index 1');
  assert.equal(result[2].end, 6.8);
  assert.strictEqual(result[1], recomputedCues[1], 'cue at stored index 1 must not be overridden');
  assert.strictEqual(result[0], recomputedCues[0]);
  assert.strictEqual(result[3], recomputedCues[3]);
});

test('CRITICAL: applyCaptionOverride — stale anchor (no match) emits Hinglish QC warning and skips', () => {
  const cues = [
    { start: 0, end: 3, text: 'Completely new narration' },
    { start: 3, end: 7, text: 'Different text entirely' },
  ];
  // anchorText no longer present in any cue
  const override = {
    cueIndex: 0,
    startMs: 500,
    endMs: 2500,
    text: 'Old override text',
    anchorText: 'old source cue text not in current narration',
    anchorStartMs: 0,
  };

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const result = applyCaptionOverride(cues, [override]);
    assert.strictEqual(result, cues, 'same cue reference returned when anchor not found (all overrides skipped)');
    assert.ok(
      warnings.some((w) => /purana|script|awaaz|dobara/i.test(w)),
      'Hinglish QC warning emitted for stale anchor',
    );
  } finally {
    console.warn = origWarn;
  }
});

test('CRITICAL: applyCaptionOverride — old override (no anchor) skipped when text at index has changed', () => {
  // Simulates: override was saved for cue whose text was 'Original narration',
  // then cues were regenerated and index 0 now holds 'New cue after regeneration'.
  const cues = [
    { start: 0, end: 3, text: 'New cue after regeneration' },
    { start: 3, end: 7, text: 'Another cue' },
  ];
  // Old-format override (no anchorText): override text 'Old display text' ≠ cues[0].text
  const oldOverride = { cueIndex: 0, startMs: 200, endMs: 2800, text: 'Old display text' };

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const result = applyCaptionOverride(cues, [oldOverride]);
    assert.strictEqual(result, cues, 'stale old override skipped — same cue array reference returned');
    assert.ok(
      warnings.some((w) => /purana|script|awaaz|dobara/i.test(w)),
      'QC warning emitted for stale old override',
    );
  } finally {
    console.warn = origWarn;
  }
});

test('CRITICAL: caption.override command — stores anchorText and anchorStartMs from context.cues', () => {
  const { db, item } = fixture();
  const project = getEditorDraft(db, item.id).project;
  const cues = [
    { start: 0.0, end: 2.5, text: 'Namaskar dosto' },
    { start: 2.5, end: 5.0, text: 'Aaj ki baat karte hain' },
    { start: 5.0, end: 8.0, text: 'Yahan ek step hai' },
  ];
  // Timing-only change — override text equals source text
  const result = applyEditorCommand(project, {
    type: 'caption.override',
    cueIndex: 1,
    startMs: 2600,
    endMs: 4900,
    text: 'Aaj ki baat karte hain',
  }, { cues, duration: 10 });

  const stored = result.project.package.editSettings?.captionOverride?.[0];
  assert.ok(stored, 'override stored in editSettings.captionOverride');
  assert.equal(stored.anchorText, 'aaj ki baat karte hain', 'anchorText = normalized source cue text');
  assert.equal(stored.anchorStartMs, 2500, 'anchorStartMs = source cue start converted to ms');
});

// ── MEDIUM: post-application final-list overlap check ─────────────────────────

test('MEDIUM: editedCaptionCues — two overrides each valid by original-neighbour check but overlap in final list → later dropped with QC warning', () => {
  // Gap between cue 1 (ends 4) and cue 2 (starts 7). Both overrides fill into the gap:
  //   Override A (cue 1): extends end to 6.0 s  → OK vs original cue 2 start=7 ✓
  //   Override B (cue 2): moves start to 5.0 s  → OK vs original cue 1 end=4 ✓
  // After both applied: cue 1 ends at 6, cue 2 starts at 5 → 6 > 5 → OVERLAP → drop override B.
  const cues = [
    { start: 0, end: 2, text: 'First' },
    { start: 2, end: 4, text: 'Second' },
    { start: 7, end: 10, text: 'Third' },   // gap 4→7
  ];
  const pkg = {
    editSettings: {
      captionOverride: [
        { cueIndex: 1, startMs: 2000, endMs: 6000, text: 'Second', anchorText: 'second', anchorStartMs: 2000 },
        { cueIndex: 2, startMs: 5000, endMs: 9000, text: 'Third', anchorText: 'third', anchorStartMs: 7000 },
      ],
    },
  };

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const result = editedCaptionCues(cues, pkg, 12);
    // Override A (cue 1): applied (end=6)
    assert.equal(result[1].end, 6, 'override A applied — end extended to 6 s');
    // Override B (cue 2): dropped because final cue 1 ends at 6 > cue 2 new start 5
    assert.equal(result[2].start, 7, 'override B dropped — reverted to original start 7 s');
    assert.equal(result[2].end, 10, 'override B dropped — reverted to original end 10 s');
    assert.ok(
      warnings.some((w) => /overlap|QC/i.test(w)),
      'QC warning emitted for post-application overlap',
    );
  } finally {
    console.warn = origWarn;
  }
});

// ── stale-render: editorCaptions returns older-version render cues ─────────────

test('editorCaptions — render on older version returns source:stale-render with cues', () => {
  // Create content with v1, insert a succeeded render with SRT on v1, then add v2 (making v2 current).
  // editorCaptions must find the v1 render across the version boundary and return source:'stale-render'.
  const db = freshDb('editorCaptions-stale');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Stale render fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'context', 'explanation'].map((role, i) => ({
    ...source.scenes[0], id: `s${i + 1}`, role,
    narration: `Point ${i + 1} is here.`, claimIds: [], beats: [], delivery: undefined,
  }));
  const pkg = { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } };

  // Apply v1
  const v1 = addVersion(db, item.id, pkg, { createdBy: 'test' });

  // Write a real SRT file inside paths.media so ownedMediaFile passes
  const srtDir = path.join(paths.media, item.id, newId('rnd'));
  fs.mkdirSync(srtDir, { recursive: true });
  const srtFile = path.join(srtDir, 'captions.srt');
  fs.writeFileSync(
    srtFile,
    '1\n00:00:00,000 --> 00:00:02,000\nFirst caption\n\n2\n00:00:02,500 --> 00:00:05,000\nSecond caption\n',
  );

  // Insert a succeeded render for v1 pointing to the SRT
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, video_path, srt_path, duration_s, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?)",
    newId('rnd'), item.id, v1.id, path.join(srtDir, 'final.mp4'), srtFile, 5, nowIso(),
  );

  // Apply v2 — the render is now on an older version
  const v2 = addVersion(db, item.id, { ...pkg }, { createdBy: 'test' });
  assert.notEqual(v1.id, v2.id, 'v2 must be a different version');

  const result = editorCaptions(db, item.id);
  assert.equal(result.source, 'stale-render', 'source must be stale-render when render belongs to an older version');
  assert.ok(result.cues.length > 0, 'cues from the older render are returned for read-only display');
  assert.equal(result.cues[0].text, 'First caption', 'first cue text matches SRT content');
});

test('editorCaptions — no render at all returns source:not-rendered with empty cues', () => {
  // fixture() has a version but no render for any version
  const { db, item } = fixture();
  const result = editorCaptions(db, item.id);
  assert.equal(result.source, 'not-rendered', 'source is not-rendered when no render exists at all');
  assert.equal(result.cues.length, 0, 'empty cues when no render exists');
});
