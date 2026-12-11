// "Next: Post" (P1D D8): the pages the Real screen shots captured, as the storyboard's own page choices. The Real screen job (D3)
// kept only a small picture for the Make screen and left the capture itself as a page_still asset of the video; this finds that
// capture again (the storyboard's reusableCapture: this video's, recent, with every line on it) and gives back the choice that
// carries its asset id and its marks. Nothing is captured here: a page that is not on file any more is simply not given, and
// apply-looks.js then says which shot has no page.
import { evidenceMap, pageChoice } from './adapters/screen-render.js';
import { needsPage } from './apply-looks.js';
import { resolvePage } from '../content/storyboard-job.js';

const NO_CAPTURE = async () => {
  throw Object.assign(new Error('not captured'), { code: 'no_capture' });
};

/**
 * `looks` = [{ lineId, look }] -> { lineId: page choice } for the lines that need a captured page and have one. `remade` = the
 * line ids whose Real screen shot is made for this version: a line that already shows a page is looked at again too, so a page
 * captured again goes in (apply-looks.js anotherPage); with no page found it simply keeps the one it shows.
 */
export async function capturedPages({ db, pkg, contentId, looks, remade = [] }) {
  const evidenceById = evidenceMap(db, pkg);
  const wanted = looks.filter((l) => {
    const scene = pkg.scenes.find((s) => s.id === l.lineId);
    return scene && (needsPage(scene, l.look) || (l.look === 'screen' && remade.includes(l.lineId) && scene.broll?.kind === 'page'));
  });
  const found = await Promise.all(wanted.map(async ({ lineId }) => {
    const choice = pageChoice(pkg, evidenceById, lineId);
    return choice ? [lineId, await resolvePage({ db, pkg, contentId, capture: NO_CAPTURE, log: () => {}, evidenceById }, choice)] : null;
  }));
  return Object.fromEntries(found.filter(Boolean));
}
