// A3: Shot sheet per script — pure function, no network, no mutation.
// Produces a printable, phone-readable shot order from the approved package:
//   hook line first (big) → face note → each scene in order → CTA keyword.
//
// IMPORTANT: all string values are returned RAW (plain text, not HTML-escaped).
// The view layer (studio-shotsheet.js) uses the html`` template tag which
// escapes them at render time.  Escaping here would cause double-encoding.
import { hookLineOf } from '../qc/hook.js';

/**
 * Build a printable shot sheet from the content package.  Pure function.
 * Returns raw (unescaped) strings; the view's html`` tag handles escaping.
 *
 * @param {object} pkg  Content package (read-only)
 * @returns {{
 *   hookLine:  string,           // raw hook headline
 *   faceNote:  string,           // Hinglish face/recording reminder (static)
 *   items: Array<{
 *     sceneId:    string,
 *     role:       string,
 *     narration:  string,        // raw spoken line(s)
 *     screenStep: string|null,   // raw broll kind hint, or null
 *   }>,
 *   cta: string,                 // raw CTA text (comment keyword)
 * }}
 */
export function buildShotSheet(pkg) {
  const hookLine = String(hookLineOf(pkg) ?? pkg.hooks?.[pkg.recommendedHook ?? 0]?.text ?? '');
  const faceNote = 'Chehra close-up mein rakho';

  const items = (pkg.scenes ?? []).map((scene) => ({
    sceneId:    scene.id ?? '',
    role:       scene.role ?? '',
    narration:  String(scene.narration ?? ''),
    screenStep: scene.broll?.kind ? `[${scene.broll.kind}]` : null,
  }));

  const cta = String(pkg.cta?.text ?? '');

  return Object.freeze({ hookLine, faceNote, items: Object.freeze(items), cta });
}
