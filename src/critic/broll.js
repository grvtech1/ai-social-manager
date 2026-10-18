// Page cards, judged from the render's own facts: the page engine measures its camera on every frame
// (page-motion.js cameraFacts) and the render keeps those facts per point (timings.scenes[].pageFacts).

/**
 * { checked, bands: [{ sceneId, point, px, at }], early: [{ sceneId, point, at }] }: the page cards whose view left
 * the page by more than `failOffPagePx` (a white band), and those whose camera moved within `warnFirstMoveS` of the
 * card arriving.
 */
export function brollFindings(timings, { failOffPagePx = 2, warnFirstMoveS = 0.9 } = {}) {
  const pages = (timings?.scenes ?? []).map((s, i) => ({ s, point: i + 1 })).filter(({ s }) => s.clip === 'page' && s.pageFacts);
  const bands = pages
    .filter(({ s }) => Number(s.pageFacts.offPagePx) > failOffPagePx)
    .map(({ s, point }) => ({ sceneId: s.sceneId, point, px: s.pageFacts.offPagePx, at: s.pageFacts.offPageAt }));
  const early = pages
    .filter(({ s }) => Number.isFinite(s.pageFacts.firstMoveAt) && s.pageFacts.firstMoveAt < warnFirstMoveS)
    .map(({ s, point }) => ({ sceneId: s.sceneId, point, at: s.pageFacts.firstMoveAt }));
  return { checked: pages.length, bands, early };
}
