// "Play what changed" on the Edit screen: the words the last change was about, from the document before it and the one after it.
// Pure. A word counts when it came in or went out, when its speed changed, or when something else stands over it now.
const BESIDE = 2; // words heard before and after the place
const MOST = 30; // s: a change over a longer stretch is the whole video, not a place in it

const same = (a, b) => a.takeId === b.takeId && a.words.length === b.words.length;

/** What stands on each word, as text: files and cards over it (by themselves, not by their number in the list) and effects. */
function standing(doc) {
  const on = doc.words.map((w) => `${w.kept} ${w.speed ?? ''}`);
  const put = ({ fromWord, toWord }, what) => { for (let i = fromWord; i <= toWord; i += 1) on[i] = `${on[i]} ${what}`; };
  for (const { fromWord, toWord, look, text, file } of doc.inserts) put({ fromWord, toWord }, JSON.stringify([fromWord, toWord, look, text, file]));
  for (const { n: _n, ...effect } of doc.effects) put(effect, JSON.stringify(effect));
  return on;
}

/** { fromWord, toWord }: the changed words with two words of the video before and after them, or null: nothing to play. */
export function touchedWords(before, after, { most = MOST } = {}) {
  if (!before || !after || !same(before, after)) return null;
  const [was, is] = [standing(before), standing(after)];
  const changed = is.flatMap((text, i) => (text === was[i] ? [] : [i]));
  if (!changed.length) return null;
  const heard = after.words.filter((w) => w.kept).map((w) => w.i);
  const ahead = heard.filter((i) => i < changed[0]).slice(-BESIDE);
  const behind = heard.filter((i) => i > changed.at(-1)).slice(0, BESIDE);
  const inside = heard.filter((i) => i >= changed[0] && i <= changed.at(-1));
  const all = [...ahead, ...inside, ...behind];
  if (!all.length || after.words[all.at(-1)].end - after.words[all[0]].start > most) return null;
  return { fromWord: all[0], toWord: all.at(-1) };
}
