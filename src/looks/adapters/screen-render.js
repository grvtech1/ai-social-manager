// Real screen, the part the job runs (P1D D3): find the page that says one line, capture it when it is not captured yet, and hand
// back the picture. It reuses the storyboard's own steps (the same checks of the words, the same capture, the same wait for a
// busy browser); nothing is saved on the video: no version, no look, no approval. A run that cannot show the page says why, plainly.
//   renderScreen(ctx, shot, { pkg, scene, capture }) -> { from }   `from` = the picture's file (it is copied, never moved)
import fs from 'node:fs';
import { AppError } from '../../core/errors.js';
import { evidenceByIds } from '../../research/evidence.js';
import { CAPTURE_REASON, resolvePage } from '../../content/storyboard-job.js';
import { checkChoice, highlightLine, pointContexts } from '../../scripting/storyboard.js';

const SITE_BLOCKED = 'the site did not let the capture through';
const WHY = 'Real screen: the source says it, with the line highlighted.';

const noPage = () => new AppError('no_page_for_line', 'No page of this video says this line.', { status: 409 });

/** The picture of a page this line already shows (a capture of the video), or null. */
function ownPicture(db, scene) {
  if (scene.broll?.kind !== 'page' || typeof scene.broll.assetId !== 'string') return null;
  const row = db.get("SELECT path FROM assets WHERE id = ? AND kind = 'page_still'", scene.broll.assetId);
  return row?.path && fs.existsSync(row.path) ? { from: row.path, assetId: scene.broll.assetId } : null;
}

/** The first page choice the rules accept for this line: a source that quotes it word for word, the quote highlighted. */
export const pageChoice = (pkg, evidenceById, sceneId) => choiceIn(pkg, evidenceById, pointContexts(pkg, evidenceById).find((c) => c.scene.id === sceneId));

function choiceIn(pkg, evidenceById, ctx) {
  for (const proof of (ctx?.proofs ?? []).filter((p) => p.quote && p.sourceId)) {
    const line = highlightLine(proof.quote, proof.found);
    if (!line) continue;
    const checked = checkChoice({ kind: 'page', by: 'owner', sourceId: proof.sourceId, lines: [{ text: line }], why: WHY }, ctx, { pkg, evidenceById });
    if (checked.ok) return checked.choice;
  }
  return null;
}

/**
 * The lines Real screen can show nothing for (ids): no page of theirs, and no source of the video says them. The Make screen does not offer
 * the look there. None for a video with no web page at all: availability.js says that for the whole video. A recording plays as it is.
 */
export function linesWithoutPage(db, pkg) {
  if (!pkg.sources?.length) return new Set();
  const evidenceById = evidenceMap(db, pkg);
  if (!Object.keys(evidenceById).length) return new Set();
  const isBare = (ctx) => ctx.scene.broll?.kind !== 'recording' && !ownPicture(db, ctx.scene) && !choiceIn(pkg, evidenceById, ctx);
  return new Set(pointContexts(pkg, evidenceById).filter(isBare).map((ctx) => ctx.scene.id));
}

export const evidenceMap = (db, pkg) => Object.fromEntries(evidenceByIds(db, [...new Set(pkg.sources.map((s) => s.evidenceId).filter(Boolean))]).map((e) => [e.id, e]));

/** -> { from, assetId }: the picture's file and the page_still asset it is a picture of (the job keeps it for Next: Check). `fresh` = a shot made again: the page is captured anew (a new asset), never the picture the line shows or a recent capture. */
export async function renderScreen({ db, log = () => {} }, shot, { pkg, scene, capture, fresh = false }) {
  const own = ownPicture(db, scene);
  if (own && !fresh) return own;
  const evidenceById = evidenceMap(db, pkg);
  const choice = pageChoice(pkg, evidenceById, scene.id);
  if (!choice && own) return own; // the page he chose himself: no source says the line, so there is no other to capture
  if (!choice) throw noPage();
  let failure = null;
  const watching = async (args) => {
    try {
      return await capture(args);
    } catch (err) {
      failure = err;
      throw err;
    }
  };
  const shown = await resolvePage({ db, pkg, contentId: shot.contentId, capture: watching, log, evidenceById, fresh }, choice);
  const asset = shown.kind === 'page' && shown.assetId ? db.get("SELECT path FROM assets WHERE id = ? AND kind = 'page_still'", shown.assetId) : null;
  if (asset?.path && fs.existsSync(asset.path)) return { from: asset.path, assetId: shown.assetId };
  if (failure) throw new AppError('screen_capture_failed', `The page could not be captured: ${CAPTURE_REASON[failure.code] ?? SITE_BLOCKED}.`, { status: 502 });
  throw new AppError('line_not_on_page', 'The line is not on the page that was captured.', { status: 409 });
}
