// Speaking in your own words is encouraged — but a number that comes from a source (a price,
// a percentage, "3.5 characters per token") must be said as the source says it. This finds
// sourced numbers that were not heard in the scene where they belong.
import { NUMBER_WORDS, normToken, similar } from './align.js';

const NUMBER = /\d+(?:[.,]\d+)?/g;

/** Normalised spoken text of a scene: number words → digits, "three point five" → "3.5". */
function spokenDigits(ws) {
  // Keep decimal points (3.5) — only strip other punctuation.
  return ws.map((w) => {
    const t = String(w.text).toLowerCase().replace(/[^\p{L}\p{N}.%,]+/gu, '').replace(/[.,]+$/, '');
    return NUMBER_WORDS[t] ?? t;
  }).join(' ').replace(/(\d+) point (\d+)/g, '$1.$2').replace(/(\d),(\d{3})/g, '$1$2');
}

/**
 * The call to action when it was not said: { scene, sceneId } — fewer than half of its words heard in
 * its point or the one before (in a free recording a point's border can be a sentence off). null when
 * it was said, or the script has none.
 */
export function unheardCta(pkg, spokenScenes) {
  const i = pkg.scenes.map((s) => s.role).lastIndexOf('cta');
  if (i < 0) return null;
  const want = String(pkg.scenes[i].narration).split(/\s+/).map(normToken).filter((n) => n && n.length >= 3);
  if (!want.length) return null;
  const heard = [...(spokenScenes[i - 1] ?? []), ...(spokenScenes[i] ?? [])].map((w) => normToken(w.text)).filter(Boolean);
  const found = want.filter((n) => heard.some((h) => similar(n, h))).length;
  return found / want.length < 0.5 ? { scene: i, sceneId: pkg.scenes[i].id } : null;
}

/** [{ scene: index, sceneId, numbers: ['3.5'] }] for sourced numbers that were not heard. */
export function missingSpokenFacts(pkg, spokenScenes) {
  const claimsById = Object.fromEntries(pkg.claims.map((c) => [c.id, c]));
  const out = [];
  pkg.scenes.forEach((scene, i) => {
    const sourced = scene.claimIds.map((id) => claimsById[id]).filter((c) => c && c.sourceIds.length && c.type !== 'advice');
    const numbers = [...new Set(sourced.flatMap((c) => c.text.match(NUMBER) ?? []).map((n) => n.replace(',', '')))];
    // Only numbers you are meant to say: those that also appear in this scene's script line.
    const inScript = numbers.filter((n) => scene.narration.replace(/,/g, '').includes(n));
    if (!inScript.length) return;
    const heard = spokenDigits(spokenScenes[i] ?? []);
    const missing = inScript.filter((n) => !new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}($|[^\\d])`).test(heard));
    if (missing.length) out.push({ scene: i, sceneId: scene.id, numbers: missing });
  });
  return out;
}
