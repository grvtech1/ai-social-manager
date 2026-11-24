// The receiver side of the "Fix this shot" deep link (#/editor/<id>?step=..&finding=..). A finding belongs to a render and a
// render to one version: the link is followed only when that version is the draft's own base, which is the video's
// current version. Pure.
export const OLDER_CUT_MESSAGE = 'This finding is about an older cut. Open the current version';

const named = (value) => typeof value === 'string' && value.length > 0;

/**
 * `finding.versionId` is the version of the render the finding was made on (the caller reads it from that render's row);
 * `draft` is the editor draft ({ baseVersionId, stale }). Anything unreadable, or a stale draft, is "no".
 */
export function findingTargetsCurrentVersion(finding, draft) {
  return named(finding?.versionId) && named(draft?.baseVersionId) && finding.versionId === draft.baseVersionId && draft.stale !== true;
}
