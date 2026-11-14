// E1-C: inspector/scene.js — pure data model for the inspector column.
// inspectorGroups(block, draft) → array of { key, label }
// SCENE_LIMITS, CAPTION_LIMITS — shared by caption.js (re-exported) and panels.
// No DOM import: lib.js reads `document` at load time, so pure tests would fail.
// Rendering lives in inspector/scene.view.js (browser-only). R4-V2 E1.
import { STRINGS } from '../../../strings/en.js';

const T = STRINGS.editor.inspector;

/** Scene count limits (plan §4.3: 3–10 scenes). */
export const SCENE_LIMITS = Object.freeze({ min: 3, max: 10 });

/** Caption limits (plan §4.3). */
export const CAPTION_LIMITS = Object.freeze({
  fontSize: { min: 24, max: 100 },
});

/**
 * inspectorGroups(block, draft) → Array<{ key: string, label: string }>
 *
 * Returns the ordered list of inspector group keys for the selected block.
 * Rules:
 * - null/undefined block → []
 * - face or split layout → scene + caption + voice + music
 * - cutaway layout → scene + music only (no voice/caption inspector for b-roll)
 */
export function inspectorGroups(block, _draft = {}) {
  if (!block) return [];

  const layout = block.layout ?? 'face';
  const groups = [{ key: 'scene', label: T.scene }];

  if (layout !== 'cutaway') {
    groups.push({ key: 'caption', label: T.caption });
    groups.push({ key: 'voice', label: T.voice });
  }

  groups.push({ key: 'music', label: T.music });
  return groups;
}
