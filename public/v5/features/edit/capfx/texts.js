// The words a video's captions are made from, as its package says them, and whether any are in Hindi letters: asked by the video (src/media/render.js),
// the still (src/content/caption-still.js) and the screens. No imports: a cloud render takes this folder along, without the page files around it.

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ]/; // as the render's (src/media/fonts.js): these letters join, so widths cannot be summed

export const hasHindiLetters = (texts) => texts.some((text) => DEVANAGARI.test(String(text ?? '')));
/** Every text the captions of this video are made from, as the package says them: his hand-made list, else the script with the sentences whose caption
 *  he changed or hid; and what he typed over one. */
export function captionTexts(pkg) {
  const set = pkg?.editSettings ?? {};
  const list = set.captions?.cues;
  const script = () => (set.captions?.lines ?? []).reduce(
    (all, line) => (line.was && (line.hide || line.text) ? all.replace(line.was, line.hide ? '' : line.text) : all),
    (pkg?.scenes ?? []).map((scene) => scene.narration ?? '').join('\n'),
  );
  return [...(list?.length ? list.map((cue) => cue.text) : [script()]), ...(set.captionOverride ?? []).map((over) => over.text)];
}
