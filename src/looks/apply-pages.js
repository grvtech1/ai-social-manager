// "Next: Post" (P1D D8): the pages the Real screen shots captured, as the storyboard's own page choices. The Real screen job (D3)
// kept only a small picture for the Make screen and left the capture itself as a page_still asset of the video, and it wrote that
// asset's id in its result. A line whose shot is made gets exactly that page (the one he saw), never "the newest capture of the
// page" (another line's remake could have made a newer one). A line whose shot has no asset on record (a shot made before the job
// kept it) falls back to the storyboard's reusableCapture: this video's, recent, with every line on it. The choice carries the
// asset id and its marks. Nothing is captured here: a page that is not on file any more is simply not given, and apply-looks.js
// then says which shot has no page.
import { evidenceMap, pageChoice } from './adapters/screen-render.js';
import { needsPage } from './apply-looks.js';
import { resolvePage } from '../content/storyboard-job.js';

const NO_CAPTURE = async () => {
  throw Object.assign(new Error('not captured'), { code: 'no_capture' });
};

/** The asset a shot used, when it is a page_still of this video; else null. */
const shotAsset = (db, contentId, assetId) => (typeof assetId === 'string' && assetId
  ? db.get("SELECT * FROM assets WHERE id = ? AND kind = 'page_still' AND content_id = ?", assetId, contentId) ?? null
  : null);

/**
 * `looks` = [{ lineId, look }] -> { lineId: page choice } for the lines that need a captured page and have one. `shotAssets` =
 * { lineId: asset id | null } for the lines whose Real screen shot is made for this version (the asset its job used). A line that
 * already shows a page is looked at again only when its shot has an asset on record, so a page captured again goes in
 * (apply-looks.js anotherPage); with none it keeps the page it shows.
 */
export async function capturedPages({ db, pkg, contentId, looks, shotAssets = {} }) {
  const evidenceById = evidenceMap(db, pkg);
  const found = await Promise.all(looks.map(async ({ lineId, look }) => {
    const scene = pkg.scenes.find((s) => s.id === lineId);
    if (!scene || look !== 'screen') return null;
    const asset = shotAsset(db, contentId, shotAssets[lineId]);
    const showsPage = scene.broll?.kind === 'page';
    if (!needsPage(scene, look) && !(showsPage && asset)) return null;
    const choice = pageChoice(pkg, evidenceById, lineId);
    return choice ? [lineId, await resolvePage({ db, pkg, contentId, capture: NO_CAPTURE, log: () => {}, evidenceById, useAsset: asset }, choice)] : null;
  }));
  return Object.fromEntries(found.filter(Boolean));
}
