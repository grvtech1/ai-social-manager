// The caption look a new video starts with. A video made before keeps what it has: nothing of it is touched, and no setting of his is changed.
// Pure; used where a video gets its first script or recording, and by the pages that show what a new video will look like.

export const NEW_VIDEO_LOOK = 'paper';
const PLAIN = 'colour'; // the code's own default (src/core/settings.js): a stored copy of it is not a choice of his

/** The look to give a new video, or null where he has said how his captions look: another style, no marked word, or moving captions. */
export function lookForNewVideo(settings) {
  const c = settings?.production?.captions ?? {};
  const his = (c.highlightStyle ?? PLAIN) !== PLAIN || c.highlightWord === false || c.style === 'kinetic';
  return his ? null : NEW_VIDEO_LOOK;
}

/**
 * A package as it is about to be stored, with its caption look. A new video (`isNew`) gets the look above; a script written again keeps the look
 * the one before had (`prior`, its package). A look the package already names stays. Returns the same package when there is nothing to add.
 */
export function withCaptionLook(pkg, settings, { isNew, prior = null }) {
  const own = pkg.editSettings?.captions;
  if (own?.highlightStyle !== undefined || own?.highlightWord === false) return pkg;
  const look = isNew ? lookForNewVideo(settings) : prior?.editSettings?.captions?.highlightStyle;
  return look ? { ...pkg, editSettings: { ...pkg.editSettings, captions: { ...own, highlightStyle: look } } } : pkg;
}

/** Whether these caption settings hold only the look every new video starts with: nothing of his own. */
export const isStartingLook = (captions) => Boolean(captions) && Object.keys(captions).length === 1 && captions.highlightStyle === NEW_VIDEO_LOOK;
