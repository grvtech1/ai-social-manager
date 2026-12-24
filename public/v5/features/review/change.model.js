// UI3 step 4 (F3): what kind of video this is, for the rows of "Change something". Pure. The rules are the Remake panel's (remake.model.js
// choices): a video brought in as a file or an animated one cannot be changed through the script or the shots; one made from his
// recording is changed on the Edit screen; the rest are made from a script. detail = GET /api/content/:id; workshop = reviewModel's.
import { choices } from './remake.model.js';

export function madeKind(detail, workshop) {
  const made = choices(detail);
  if (made.imported) return 'imported';
  if (made.animated) return 'animated';
  return workshop === 'edit' ? 'recording' : 'script';
}
