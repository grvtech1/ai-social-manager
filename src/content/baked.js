// A reel made outside the app (a Stage import, a native 3D reel) is a finished video with its captions and sound burned in:
// the app cannot edit its picture, cuts, captions or effects. Its versions are made by these creators.
export const BAKED_CREATORS = Object.freeze(['import', 'reels.render']);

export const BAKED_REASON = 'Made in Stage/3D: applying this makes an app render and revokes approval';

export const isBakedCreator = (createdBy) => BAKED_CREATORS.includes(createdBy);

/**
 * { bakedWarning, bakedReason } for a version made outside the app, else nothing (so other drafts keep their shape). `finished`: the
 * version has a finished reel's file all the same (his caption edit of one, finished-reel.js), whoever made it.
 */
export const bakedNotice = (version, finished = false) => (finished || isBakedCreator(version?.created_by) ? { bakedWarning: true, bakedReason: BAKED_REASON } : {});
