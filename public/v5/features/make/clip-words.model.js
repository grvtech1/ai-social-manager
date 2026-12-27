// UI3, the AI clip of one line: the words of what it shows, the minutes it takes, what is left of the week, and the words to
// paste in Flow. Pure: the answers of GET .../ai-clips and GET .../presenter in, plain values out. A number the app does not
// have stays null; it is never guessed.
const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v : '');
const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const byScene = (pairs) => Object.freeze(Object.fromEntries(pairs.filter(([id, v]) => id && v !== '' && v !== null)));
const FLOW = /^https:\/\/labs\.google\//;

/** this week's free minutes: { configured, left, budget } or null when the answer does not say. */
function accountOf(a) {
  if (!a || typeof a !== 'object') return null;
  const used = count(a.minutes);
  const budget = count(a.budgetMinutes);
  return Object.freeze({ configured: a.configured === true, budget, left: used === null || budget === null ? null : Math.max(0, Math.round(budget - used)) });
}

/** Either answer may be null (it failed): what it would have said is then empty. */
export function clipInfoOf(versionId, clips, presenter) {
  const points = list(clips?.points);
  const scenes = list(presenter?.scenes);
  const setup = count(clips?.setupMinutes);
  const url = text(presenter?.veo?.flowUrl);
  return Object.freeze({
    versionId,
    failed: !clips ? 'words' : !presenter ? 'flow' : '',
    words: byScene(points.map((p) => [p?.sceneId, text(p?.shot)])),
    prompts: byScene(scenes.map((s) => [s?.id, text(s?.veoPrompt)])),
    minutes: byScene(points.map((p) => [p?.sceneId, setup === null || count(p?.gpuMinutes) === null ? null : Math.ceil(setup + p.gpuMinutes)])),
    engine: text(clips?.engine?.label),
    account: accountOf(clips?.account),
    flowUrl: FLOW.test(url) ? url : '',
  });
}

/** What the box shows: what he typed (also when he emptied it), else the words written with the script. */
export const boxWords = (info, lineId, typed) => (typeof typed === 'string' ? typed : info?.words[lineId] ?? '');

/**
 * What "Copy the words for Flow" copies. The script's full note for Flow when his words are the script's; his words in its
 * SHOT line when he changed them. '' when nothing was written yet: a note that only asks to write a shot is not copied.
 */
export function flowWords(info, lineId, typed) {
  const written = info?.words[lineId] ?? '';
  const said = boxWords(info, lineId, typed).replace(/\s+/g, ' ').trim();
  if (!said) return '';
  const full = info?.prompts[lineId] ?? '';
  if (full && said === written) return full;
  return /^SHOT: .*$/m.test(full) ? full.replace(/^SHOT: .*$/m, () => `SHOT: ${said}`) : said;
}
