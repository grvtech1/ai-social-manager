// What the classic screens say about a finished video (made in Stage or as a 3D reel). `finishedVideo` comes with the video's detail:
// true when the file he sees now is one, so a render would replace it.
export const REPLACES_FINISHED = 'This replaces your finished video with a new one made by the app. Continue?';
export const FINISHED_NOTICE = 'This is a finished video. Saving an edit replaces it with a new video made by the app.';

export const mayReplace = (finishedVideo, ask = (text) => confirm(text)) => !finishedVideo || ask(REPLACES_FINISHED);

/** The message after an upload in the classic form (`asset`: the server's answer). */
export function uploadSaid(asset, kind, name) {
  if (asset.notApplied) return asset.notApplied;
  return kind === 'audio_narration' ? 'Narration uploaded. Use Regenerate → Render to rebuild the video with your voice.' : `Uploaded ${name}. Use Edit → "Insert a real media scene".`;
}
