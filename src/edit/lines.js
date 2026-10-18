// The script as the lines he says: each point's narration cut into sentences (a decimal point like "4.5" is not a
// sentence end). Each line keeps its point, its place and its words for matching (tokens.js).
import { tokensOf } from './tokens.js';

/** A narration cut into sentences: on . ? ! followed by a space or the end, never between two digits. */
export function sentences(text) {
  return String(text ?? '')
    .split(/(?<=[.?!])(?<!\d\.(?=\d))\s+/)
    .map((s) => s.trim())
    .filter((s) => tokensOf(s).length > 0);
}

/** [{ id, sceneId, scene (0-based), index (in the video), text, tokens }] for the package's points, in order. */
export function scriptLines(pkg) {
  const out = [];
  (pkg?.scenes ?? []).forEach((scene, sceneIndex) => {
    sentences(scene.narration).forEach((text, k) => {
      out.push({ id: `${scene.id}:${k + 1}`, sceneId: scene.id, scene: sceneIndex, index: out.length, text, tokens: tokensOf(text) });
    });
  });
  return out;
}
