// The critic's story check for a clip joined line by line (src/content/story-plan.js): every line of the script is
// in the video, or he left it out himself ('leave' a line no take holds, 'drop' one a take holds) — a story line is
// never dropped without his OK (102 lost two this way) —
// and every line the video keeps has his voice where the join put it (a seek gone wrong would leave silence there).
// Measured on this PC from the join's own record and the render's voice track; nothing is transcribed.
import { scriptLines } from '../edit/lines.js';
import { tokensOf } from '../edit/tokens.js';

const sameText = (a, b) => tokensOf(a).join(' ') === tokensOf(b).join(' ');
// His decisions that leave a line out (story-plan.js LINE_DECISIONS): nothing else excuses a gap.
const HIS_LEAVE = new Set(['leave', 'drop']);

/**
 * { checked, missing: [{ id, text, why }], silent: [{ id, at, share }] }. scenes: the script's; joined: the clip's
 * joinedFrom (lines engine); decisions: { [lineId]: 'leave' | 'drop' } (his); speech: 10 ms levels (dB) of the voice track,
 * on the video's clock, or null; gate: the level above which a window is speech.
 */
export function storyFindings({ scenes, joined, decisions = {}, speech = null, gate = -45, minSpeechShare = 0.3 }) {
  const lines = scriptLines({ scenes });
  const inClip = new Map((joined?.lines ?? []).map((l) => [l.id, l]));
  const missing = lines.filter((l) => !HIS_LEAVE.has(decisions[l.id])).flatMap((l) => {
    const got = inClip.get(l.id);
    if (!got) return [{ id: l.id, text: l.text, why: 'not in the video' }];
    // The script changed after the join: the clip says the old line.
    if (got.text && !sameText(got.text, l.text)) return [{ id: l.id, text: l.text, why: 'changed in the script after the join' }];
    return [];
  });
  const silent = [];
  if (speech?.length) {
    for (const l of joined?.lines ?? []) {
      const i0 = Math.max(0, Math.floor(l.start * 100));
      const i1 = Math.min(speech.length, Math.ceil(l.end * 100));
      if (i1 - i0 < 10) continue;
      let on = 0;
      for (let i = i0; i < i1; i += 1) if (speech[i] >= gate) on += 1;
      const share = on / (i1 - i0);
      if (share < minSpeechShare) silent.push({ id: l.id, at: l.start, share: Math.round(share * 100) / 100 });
    }
  }
  return { checked: lines.length, missing, silent };
}
