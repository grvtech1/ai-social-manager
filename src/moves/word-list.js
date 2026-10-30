// src/moves/word-list.js — shared word-list builder for the moves subsystem.
//
// Both the director (api-moves.js/buildDirectorInput) and the render hook
// (render.js/renderMoveOverlays) need the same flat word list with consistent
// idx values so that anchor.wordIdx from the director resolves to the same word
// at render time. This single module is the authoritative source.
//
// Priority (highest to lowest):
//   0. Latest succeeded render's timings_json.moveWords for this version —
//      these are POST-EDIT times (after word trims, take plan, scene order)
//      and have the exact same idx sequence the render used.
//   1. audio_narration asset transcript (uploaded narration with ASR times)
//   2. presenter_video asset transcript (camera recording with ASR times)
//   3. Synthetic fallback (0.5 s/word, sequential) — marked synthetic: true
//      so callers can show "Pehle ek render banao — times andaaze se hain".
//
// Returns { scenes, transcript, synthetic }
//   scenes:     Array<{ text: string, words: Array<{text,start,end,idx}> }>
//   transcript: Array<{text,start,end,idx}> — flat, idx = global sequential index
//   synthetic:  boolean — true only when forced to estimate (no render, no transcript)
import { savedTranscript } from '../media/transcript.js';
import { parseJson } from '../core/util.js';

/**
 * Build a flat word list for the moves director/render from saved transcripts.
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} contentId
 * @param {Array<{narration?: string, text?: string}>} pkgScenes — scenes from the content package
 * @param {{ versionId?: string }} [opts]
 * @returns {{ scenes: Array, transcript: Array<{text,start,end,idx}>, synthetic: boolean }}
 */
export function buildMovesWordList(db, contentId, pkgScenes, { versionId } = {}) {
  // 0. Latest succeeded render's moveWords for this version (post-edit, exact idx match).
  if (versionId) {
    const renderRow = db.get(
      "SELECT timings_json FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
      versionId,
    );
    const moveWords = parseJson(renderRow?.timings_json, null)?.moveWords;
    if (Array.isArray(moveWords) && moveWords.length > 0) {
      return _buildFromFlatWords(moveWords, pkgScenes);
    }
  }

  // 1. Try audio_narration (uploaded narration file)
  const narrationAsset = db.get(
    "SELECT meta_json FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1",
    contentId,
  );
  const fromNarration = savedTranscript(narrationAsset);
  if (fromNarration?.words?.length) {
    return _buildFromSavedWords(fromNarration.words, pkgScenes);
  }

  // 2. Try presenter_video (camera face recording)
  const presenterAsset = db.get(
    "SELECT meta_json FROM assets WHERE content_id = ? AND kind = 'presenter_video' ORDER BY created_at DESC LIMIT 1",
    contentId,
  );
  const fromPresenter = savedTranscript(presenterAsset);
  if (fromPresenter?.words?.length) {
    return _buildFromSavedWords(fromPresenter.words, pkgScenes);
  }

  // 3. Synthetic fallback
  return _buildSynthetic(pkgScenes);
}

// ── internals ──────────────────────────────────────────────────────────────────

/**
 * Build scenes from an already-flat word array that already has idx assigned
 * (e.g. from timings_json.moveWords).
 */
function _buildFromFlatWords(flatWords, pkgScenes) {
  // Re-distribute across scenes by narration word-count proportion (same as _buildFromSavedWords).
  const sceneLengths = pkgScenes.map(
    (s) => (s.narration ?? s.text ?? '').trim().split(/\s+/).filter(Boolean).length,
  );
  const totalWords = sceneLengths.reduce((a, b) => a + b, 0) || 1;

  let cursor = 0;
  const scenes = pkgScenes.map((s, i) => {
    const proportion = sceneLengths[i] / totalWords;
    const count = i === pkgScenes.length - 1
      ? flatWords.length - cursor
      : Math.round(proportion * flatWords.length);
    const sw = flatWords.slice(cursor, cursor + count);
    cursor += sw.length;
    return { text: s.narration ?? s.text ?? '', words: sw };
  });

  return { scenes, transcript: flatWords, synthetic: false };
}

/**
 * Build scenes + flat transcript from a saved transcript's word array.
 * Distributes words across scenes by narration-text word-count proportion.
 */
function _buildFromSavedWords(savedWords, pkgScenes) {
  const flatWords = savedWords.map((w, i) => ({ ...w, idx: i }));

  const sceneLengths = pkgScenes.map(
    (s) => (s.narration ?? s.text ?? '').trim().split(/\s+/).filter(Boolean).length,
  );
  const totalWords = sceneLengths.reduce((a, b) => a + b, 0) || 1;

  let cursor = 0;
  const scenes = pkgScenes.map((s, i) => {
    const proportion = sceneLengths[i] / totalWords;
    const count = i === pkgScenes.length - 1
      ? flatWords.length - cursor
      : Math.round(proportion * flatWords.length);
    const sw = flatWords.slice(cursor, cursor + count);
    cursor += sw.length;
    return { text: s.narration ?? s.text ?? '', words: sw };
  });

  return { scenes, transcript: flatWords, synthetic: false };
}

/**
 * Synthetic fallback: 0.5 s per word, sequential idx.
 * Returns synthetic: true so the UI can show "Pehle ek render banao — times andaaze se hain".
 */
function _buildSynthetic(pkgScenes) {
  let globalIdx = 0;
  const transcript = [];
  const scenes = pkgScenes.map((s) => {
    const text = s.narration ?? s.text ?? '';
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    const sw = tokens.map((token) => {
      const start = globalIdx * 0.5;
      const w = { text: token, start, end: start + 0.4, idx: globalIdx };
      globalIdx += 1;
      transcript.push(w);
      return { ...w };
    });
    return { text, words: sw };
  });
  return { scenes, transcript, synthetic: true };
}
