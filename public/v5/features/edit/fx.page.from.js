// Which web page a page close-up, a page on the wall, a marker line or a hand circle stands on, and which words of it.
// The video (src/media/footage-effects.js) and the Edit screen (fx.page.model.js) both ask here, so they never differ. Pure.

export const MARKS = new Set(['marker', 'circle']); // they ink the marked words; a page close-up shows them
export const PRINTED = new Set(['page', 'wallpage', ...MARKS]);

/** The page the effect brings with it ({ assetId, text }), or null: then it takes the page of its point. */
export const ownPage = (effect) => (effect.params?.from?.assetId ? effect.params.from : null);

/** { assetId, spec, own } of the page this effect stands on, or null. `spec`: { marks, blur?, coverFields? }. */
export function pageOfEffect(effect, pkg) {
  const scenes = pkg?.scenes ?? [];
  const own = ownPage(effect);
  if (own) {
    // what a point blurs on this same page stays hidden here too; form fields stay covered
    const blur = scenes.filter((s) => s.broll?.assetId === own.assetId).flatMap((s) => s.broll.page?.blur ?? []);
    return { assetId: own.assetId, spec: { marks: [{ text: own.text }], ...(blur.length ? { blur } : {}) }, own: true };
  }
  const broll = scenes.find((s) => s.id === effect.anchor.sceneId)?.broll;
  return broll?.kind === 'page' && broll.assetId ? { assetId: broll.assetId, spec: broll.page, own: false } : null;
}

/** Which of the point's marked phrases a line or a circle takes, in the order he says them. */
export function markTurn(effects, effect) {
  if (ownPage(effect)) return 0;
  return effects.filter((e) => MARKS.has(e.effect) && !ownPage(e) && e.anchor.sceneId === effect.anchor.sceneId)
    .sort((a, b) => a.anchor.firstWord - b.anchor.firstWord).indexOf(effect);
}
