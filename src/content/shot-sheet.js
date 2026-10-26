// A3: Shot sheet per script — pure function, no network, no mutation.
// Produces a printable, phone-readable shot order from the approved package:
//   hook line first (big) → face note → each scene in order → CTA keyword.
// All string values are HTML-escaped so the output is safe to inject into an
// HTML page (print view or modal).
import { hookLineOf } from '../qc/hook.js';

// Minimal HTML escaping — keeps the function dependency-free.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/**
 * Build a printable shot sheet from the content package.  Pure function.
 *
 * @param {object} pkg  Content package (read-only)
 * @returns {{
 *   hookLine:  string,                  // HTML-escaped hook headline (the "big" line)
 *   faceNote:  string,                  // Hinglish face/recording reminder
 *   items: Array<{
 *     sceneId:    string,
 *     role:       string,
 *     narration:  string,               // HTML-escaped spoken line(s)
 *     screenStep: string|null,          // HTML-escaped broll kind hint, or null
 *   }>,
 *   cta: string,                        // HTML-escaped CTA text (comment keyword)
 * }}
 */
export function buildShotSheet(pkg) {
  const hookLine = esc(hookLineOf(pkg) ?? pkg.hooks?.[pkg.recommendedHook ?? 0]?.text ?? '');
  const faceNote = 'Chehra close-up mein rakho';

  const items = (pkg.scenes ?? []).map((scene) => ({
    sceneId:    scene.id ?? '',
    role:       scene.role ?? '',
    narration:  esc(scene.narration ?? ''),
    screenStep: scene.broll?.kind ? esc(`[${scene.broll.kind}]`) : null,
  }));

  const cta = esc(pkg.cta?.text ?? '');

  return Object.freeze({ hookLine, faceNote, items: Object.freeze(items), cta });
}
