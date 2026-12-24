// "Next: Check" (P1D D8): the pages the Real screen shots captured, as the storyboard's own page choices. The Real screen job (D3)
// kept only a small picture for the Make screen and left the capture itself as a page_still asset of the video, and it wrote that
// asset's id in its result. A line whose shot is made gets exactly that page (the one he saw), never "the newest capture of the
// page" (another line's remake could have made a newer one). When the shot's job has no asset on record:
//   - a line that needs a page (its scene does not show one) falls back to the storyboard's reusableCapture: this video's, recent,
//     with every line on it;
//   - a line that already shows a page keeps that page (no lookup at all).
// P1D has not been released, so no shot rows from before the job kept its asset exist; the fallback is only a safety net.
// When the shot names an asset that is gone (row or file) the line is refused (409 no_page_for_line, details.shots), also when it
// already shows another page: the video must never differ from the picture he saw. It never gets a newer capture he did not see.
// The choice carries the asset id and its marks. Nothing is captured here.
import fs from 'node:fs';
import { evidenceMap, pageChoice } from './adapters/screen-render.js';
import { needsPage } from './apply-looks.js';
import { resolvePage } from '../content/storyboard-job.js';

const NO_CAPTURE = async () => {
  throw Object.assign(new Error('not captured'), { code: 'no_capture' });
};

const GONE = Object.freeze({ gone: true });

/** The asset a shot used, when it is a page_still of this video and its file is still there; else null. */
function shotAsset(db, contentId, assetId) {
  if (typeof assetId !== 'string' || !assetId) return null;
  const row = db.get("SELECT * FROM assets WHERE id = ? AND kind = 'page_still' AND content_id = ?", assetId, contentId);
  return row?.path && fs.existsSync(row.path) ? row : null;
}

/**
 * `looks` = [{ lineId, look }] -> { lineId: page choice } for the lines that need a captured page and have one. `shotAssets` =
 * { lineId: asset id | null } for the lines whose Real screen shot is made for this version (the asset its job used). A line that
 * already shows a page is looked at again only when its shot has an asset on record, so a page captured again goes in
 * (apply-looks.js anotherPage); with none on record it keeps the page it shows. A recorded asset that is gone gives { gone: true }.
 */
export async function capturedPages({ db, pkg, contentId, looks, shotAssets = {} }) {
  const evidenceById = evidenceMap(db, pkg);
  const found = await Promise.all(looks.map(async ({ lineId, look }) => {
    const scene = pkg.scenes.find((s) => s.id === lineId);
    if (!scene || look !== 'screen') return null;
    const asset = shotAsset(db, contentId, shotAssets[lineId]);
    // The shot named its page but it is gone (row or file): never another capture he did not see, and never the page the line shows
    // while the Make preview showed another. The line is marked { gone: true }: apply-looks.js refuses it (409 no_page_for_line).
    if (typeof shotAssets[lineId] === 'string' && !asset) return [lineId, GONE];
    const showsPage = scene.broll?.kind === 'page';
    if (!needsPage(scene, look) && !(showsPage && asset)) return null;
    const choice = pageChoice(pkg, evidenceById, lineId);
    return choice ? [lineId, await resolvePage({ db, pkg, contentId, capture: NO_CAPTURE, log: () => {}, evidenceById, useAsset: asset }, choice)] : null;
  }));
  return Object.fromEntries(found.filter(Boolean));
}
