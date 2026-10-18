// Phase 3.3a (18 Oct 2026): fewer and better generations of his face, measured with VMAF against review 104's lossless
// base (AI-PopUp-work/rechecks/encode-chain/): intermediates at crf 12, the published master at medium crf 18 (83.2 ->
// 85.4); "fast" keeps the old encode; a preview stays the quickest.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { finalEncoder, previewSettings, PREVIEW } from '../src/media/render.js';
import { INTERMEDIATE_CRF, SEG } from '../src/media/split.js';

test('the published master: medium crf 18 by default, the old veryfast crf 20 when he picks fast, the preview quickest', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    assert.equal(settings.production.finalQuality, 'best');
    assert.deepEqual(finalEncoder(settings), { preset: 'medium', crf: 18 });
    const fast = settingsFor(db, { production: { finalQuality: 'fast' } });
    assert.deepEqual(finalEncoder(fast), { preset: fast.hardware.x264Preset, crf: 20 });
    assert.deepEqual(finalEncoder(previewSettings(settings), true), { preset: 'ultrafast', crf: PREVIEW.crf });
  } finally {
    db.close();
  }
});

test('every intermediate encode keeps crf 12 (they are all encoded again)', () => {
  assert.equal(INTERMEDIATE_CRF, 12);
  assert.equal(SEG[SEG.indexOf('-crf') + 1], '12');
});
