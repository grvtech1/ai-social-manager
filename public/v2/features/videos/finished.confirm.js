// Asked before a render replaces a finished video (made in Stage or as a 3D reel); any other video is rendered at once.
import { STRINGS } from '../../strings/en.js';

const dialog = async (options) => (await import('../../ui/confirm-dialog.js')).confirmDialog(options);

export async function mayReplace(detail, opener, ask = dialog) {
  return !detail?.finishedVideo || ask({ ...STRINGS.videos.replacesFinished, danger: true, opener });
}
