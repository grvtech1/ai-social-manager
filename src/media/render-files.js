// A render's working files: the pictures, parts and sounds a render makes on its way to the video. Once it has its
// video (or has failed) they are of no use, and they are hundreds of MB on a disk that is often nearly full.
import fs from 'node:fs';
import path from 'node:path';

export const INTERMEDIATE = /^(seg_\d+\.mp4|clip_\d+\.mp4|clip_co(_tail)?\.mp4|cold_split\.mp4|presenter_split_co\.mp4|clips\.(mp4|txt)|presenter(_tight|_active|_matte|_split|_above|_(wall|known)_\w+)?\.mp4|split\.mp4|video\.mp4|voice_\d+\.wav|narration(_src)?\.wav|segments\.txt|fonts|scene_\d+_s\d+\.png|card_\d+_s\d+\.png|cut_\d+_s\d+\.png|beat_\d+(_\d+)?\.png|hook_title(_\d+)?\.png|fx-(under|over)-\d+-(gpu|sw)\.mp4|over_\d+\.(mp4|png)|whoosh\.wav|pop\.wav|key\.wav|click\.wav|buzz\.wav|hit(_\d+)?\.wav|hook\.png|face_filter\.txt|face_mask\.png|studio_backdrop(_room)?\.png|studio_matte\.mkv|footage_matte\.mkv|steps_\d+\.txt|page_\d+\.mp4|motion_\d+\.mp4|tag_avatar\.png|tag_ai\.png|cover_src\.png|narration_tight\.wav|narration_clean\.wav|silhouette_.*\.gray)$/;

/** Remove a render folder's working files; `keepText`: keep the small text files (they say why a render failed). */
export function dropIntermediates(dir, { keepText = false } = {}) {
  if (!dir || !fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!INTERMEDIATE.test(f) || (keepText && f.endsWith('.txt'))) continue;
    fs.rmSync(path.join(dir, f), { force: true, recursive: true });
    removed += 1;
  }
  return removed;
}
