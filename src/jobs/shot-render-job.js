// The shot.render job (P1D D3): makes the picture of ONE shot (a line of the script in one look) and keeps it for the Make screen.
// Payload { contentId, versionId, lineId, look, textHash, seconds? } is set by the server (api-shots-make.js), never by the browser.
//   shotRenderJob({ db, settings, payload, log, signal }, { capture?, root? }) -> { look, bytes, seconds? }
// A shot is for the words it was asked for: when the script has a newer version, or the line has other words, it is dropped
// (a rewrite reuses line ids). The job writes only the picture and its own result: no version, no look, no approval. An error
// is made plain (no paths, no stack) before the worker keeps it; a stop (the signal) is passed on as it is.
import { AppError } from '../core/errors.js';
import { currentVersion } from '../content/store.js';
import { capturePageAsset } from '../media/page-capture.js';
import { checkedShot } from '../looks/adapters/shared.js';
import { adapterFor } from '../looks/shot-render.js';
import { previewsRoot, savePreview } from '../looks/preview-files.js';
import { lineHash } from '../looks/text-hash.js';
import { cleanText } from '../web/engine-reels-support.js';

const GENERIC = 'This shot could not be made.';
const MESSAGE_MAX = 160;

const obsolete = () => new AppError('shot_obsolete', 'The script changed while this shot waited.', { status: 409 });

/** The version and the line this shot was asked for, still there with the same words; else the shot is dropped. */
function sceneOf(db, shot) {
  const version = currentVersion(db, shot.contentId);
  const scene = version?.id === shot.versionId ? version.package.scenes.find((s) => s.id === shot.lineId) : null;
  if (!scene || lineHash(scene.narration) !== shot.textHash) throw obsolete();
  return { pkg: version.package, scene };
}

/** The same error with plain words: the code and status kept, the text cleaned, no hint (the screen words its own fix). */
const plain = (err) => (err instanceof AppError
  ? new AppError(err.code, cleanText(err.message, MESSAGE_MAX) || GENERIC, { status: err.status, retryable: false })
  : new AppError('shot_failed', cleanText(String(err?.message ?? '').split(/\r?\n/)[0], MESSAGE_MAX) || GENERIC, { status: 500, retryable: false }));

function makerOf(shot) {
  const adapter = adapterFor(shot.look);
  if (typeof adapter?.render !== 'function') {
    throw new AppError('look_unavailable', 'This look cannot be made on this screen yet.', { status: 409, details: { look: shot.look } });
  }
  return adapter;
}

export async function shotRenderJob({ db, settings, payload, log = () => {}, signal }, { capture = capturePageAsset, root = previewsRoot() } = {}) {
  const shot = checkedShot(payload);
  const adapter = makerOf(shot);
  try {
    signal?.throwIfAborted();
    const { pkg, scene } = sceneOf(db, shot);
    // fresh: set by the remake route when the shot was made before; only `true` counts (the payload is the server's own).
    const { from, assetId } = await adapter.render({ db, settings, log, signal }, shot, { pkg, scene, capture, fresh: payload.fresh === true });
    signal?.throwIfAborted();
    // The capture takes a while: ask again, right before saving, whether this is still the version and the words that were asked for.
    sceneOf(db, shot);
    const saved = savePreview({ root, ...shot, currentVersionId: currentVersion(db, shot.contentId).id, from });
    const seconds = typeof payload.seconds === 'number' && payload.seconds > 0 ? payload.seconds : null;
    // assetId: the page the picture is of (an id, no path): Next: Check puts exactly that page into the video.
    return { look: shot.look, ...(seconds ? { seconds } : {}), bytes: saved.bytes, ...(typeof assetId === 'string' && assetId ? { assetId } : {}) };
  } catch (err) {
    if (signal?.aborted) throw signal.reason ?? err;
    throw plain(err);
  }
}

