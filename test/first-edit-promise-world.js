// Made-up recordings and the checker of the First edit's promise. The checker stands on its own: it knows every word
// from the table below (its spellings, what kind it is) and uses nothing of src/edit. A recording is written in both scripts mixed, or all in
// Latin letters, as the app's own transcripts are.

const table = (kind, rows) => rows.split(' ').map((row) => ({ kind, spellings: row.split('|') }));
export const WORDS = [
  ...table('word', 'दुकान|dukaan पैसा|paisa गाड़ी|gaadi किताब|kitaab घर|ghar पानी|paani बिजली|bijli सपना|sapna मौसम|mausam दरवाज़ा|darwaza दोस्त|dost किसान|kisaan रास्ता|rasta चश्मा|chashma सब्ज़ी|sabzi'),
  // verbs, opposites, persons, times, places and tenses: two of a row are never the same thing
  ...table('word', 'बिगड़ा|bigda|bigdaa सुधरा|sudhra|sudhraa बताया|bataya बनाया|banaya लिखा|likha सीखा|seekha खोला|khola खोलेगा|kholega करवाया|karwaya खुश|khush परेशान|pareshan|pareshaan सवाल|sawaal|sawal जवाब|jawaab|jawab'),
  ...table('fact', 'मैंने|maine उसने|usne मेरा|mera तुम्हारा|tumhara आज|aaj कल|kal यहाँ|yahan वहाँ|wahan था|tha होगा|hoga है|hai'),
  ...table('english', 'refund invoice printer server login report policy offer delivery payment cashback update ship sheep'),
  ...table('name', 'Claude Paytm Zomato Flipkart'),
  ...table('number', '5|पांच|paanch 12|बारह|baarah 13|तेरह|terah 45 4.5 500 900'),
  ...table('not', 'nahi|नहीं never bina'),
  ...table('question', 'kyu|क्यों kaise|कैसे kab kahan'),
  ...table('small', 'को|ko में|mein|me का|ka की|ki तो|to|toh हाँ|haa'),
  ...table('filler', 'haan okay yes'),
];
const FILLERS = ['haan', 'okay', 'तो', 'हाँ', 'yes', 'to', 'toh', 'haa'];
const FILLERS_SAID = { mixed: ['haan', 'okay', 'तो', 'हाँ', 'yes'], roman: ['haan', 'okay', 'to', 'haa', 'yes'] };
const LATIN = /^[\x20-\x7e]+$/;
const conceptOf = new Map(WORDS.flatMap((w, id) => w.spellings.map((s) => [s.toLowerCase(), id])));
const plain = (text) => text.toLowerCase().replace(/[.…]$/, '');

/** A seeded number from 0 to 1. */
export function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (rand, a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const idsOf = (kind) => WORDS.flatMap((w, id) => (w.kind === kind ? [id] : []));
const IDS = Object.fromEntries(['word', 'english', 'name', 'number', 'not', 'question', 'small', 'fact'].map((k) => [k, idsOf(k)]));

/** One thing he wants to say, as word ids. */
function thought(rand) {
  const out = Array.from({ length: int(rand, 3, 7) }, () => pick(rand, IDS.word));
  const add = (kind, chance) => { if (rand() < chance) out.splice(int(rand, 0, out.length), 0, pick(rand, IDS[kind])); };
  add('english', 0.5);
  add('english', 0.2);
  add('name', 0.15);
  add('number', 0.35);
  add('not', 0.2);
  add('question', 0.2);
  add('small', 0.5);
  add('fact', 0.6);
  add('fact', 0.3);
  return out;
}

/** The same thing told again, changed in one of the ways he really changes it. */
function again(rand, ids) {
  const out = [...ids];
  const at = () => int(rand, 0, out.length - 1);
  const way = pick(rand, ['same', 'same', 'drop', 'add', 'number', 'not', 'question', 'english', 'english', 'english', 'word', 'fact', 'fact', 'small', 'small', 'order', 'broke', 'broke']);
  const swap = (kind) => {
    const i = out.findIndex((id) => WORDS[id].kind === kind);
    if (i >= 0) out[i] = pick(rand, IDS[kind]);
    else out.push(pick(rand, IDS[kind]));
  };
  if (way === 'drop' && out.length > 3) out.splice(at(), 1);
  if (way === 'add') out.splice(at(), 0, pick(rand, IDS.word));
  if (way === 'not') {
    const i = out.findIndex((id) => WORDS[id].kind === 'not');
    if (i >= 0) out.splice(i, 1);
    else out.push(pick(rand, IDS.not));
  }
  if (way === 'fact' || way === 'small' || way === 'number' || way === 'question' || way === 'english') swap(way);
  if (way === 'word') out[at()] = pick(rand, IDS.word);
  if (way === 'order') out.push(...out.splice(0, 2));
  if (way === 'broke') out.length = Math.min(out.length, int(rand, 2, 5));
  return out;
}

const spell = (rand, id, script) => pick(rand, script === 'roman' ? WORDS[id].spellings.filter((s) => LATIN.test(s)) : WORDS[id].spellings);

/** Short, then longer, then longer without some of the first words: the middle one can say the first and then leave. */
function chain(rand) {
  const first = Array.from({ length: 5 }, () => pick(rand, IDS.word));
  const longer = [...first, ...Array.from({ length: 7 }, () => pick(rand, IDS.word))];
  return [first, longer, longer.slice(2)];
}

/** The sentences of one recording, as lists of spelled words. */
function sentencesOf(rand, twice, script) {
  const out = [];
  const thoughts = Array.from({ length: int(rand, 4, 12) }, () => thought(rand));
  for (const ids of thoughts) {
    // a start he broke off, once with its last word wrong
    if (rand() < 0.2) out.push([...(rand() < 0.5 ? ids : [...ids.slice(0, 3), pick(rand, IDS.word)]).slice(0, 4).map((id) => spell(rand, id, script))].map((w, i, all) => (i === all.length - 1 ? `${w}…` : w)));
    out.push(ids.map((id) => spell(rand, id, script)));
    for (let n = int(rand, 0, 2); n > 0; n -= 1) out.push(again(rand, ids).map((id) => spell(rand, id, script)));
    if (rand() < 0.15) out.push(Array.from({ length: int(rand, 1, 3) }, () => pick(rand, FILLERS_SAID[script])));
    if (rand() < 0.05) out.push([script === 'roman' ? 'nahi' : 'नहीं']);
    if (rand() < 0.15) out.push(...chain(rand).map((told) => told.map((id) => spell(rand, id, script))));
  }
  if (rand() < 0.5) out.push(again(rand, thoughts[0]).map((id) => spell(rand, id, script)));
  return twice ? out.flatMap((s) => [s, s]) : out;
}

function takeOf(id, sentences) {
  const words = [];
  let t = 0.4;
  for (const parts of sentences) {
    parts.forEach((part, i) => {
      words.push({ text: i === parts.length - 1 && !part.endsWith('…') ? `${part}.` : part, start: Math.round(t * 100) / 100, end: Math.round((t + 0.3) * 100) / 100 });
      t += 0.4;
    });
    t += 1;
  }
  return { id, words };
}

const REASONS = ['repeat', 'repeat', 'aside', 'slip', 'unfinished'];

/** A model's answer: by the seed an ordinary one, "everything is a repeat", or pointers to anywhere. */
function answerOf(rand, count, seed) {
  if (seed % 10 === 0) return null;
  const hostile = seed % 7;
  return Array.from({ length: count }, (_, i) => {
    if (hostile === 1) return { use: false, reason: 'repeat', sameAs: (i + 1) % count };
    if (hostile === 2) return { use: false, reason: pick(rand, REASONS), sameAs: pick(rand, [i, -1, count + 5, null, 0]) };
    if (rand() < 0.5) return { use: true, reason: null, sameAs: null };
    return { use: false, reason: pick(rand, REASONS), sameAs: rand() < 0.7 ? int(rand, 0, count - 1) : null };
  });
}

/** Recording number `seed` in a script ('mixed' or 'roman'): { takes, answer }. */
export function recording(seed, script = 'mixed') {
  const rand = seeded(seed + 1);
  const sentences = sentencesOf(rand, seed % 9 === 0, script);
  const takes = [];
  for (let from = 0, n = 1; from < sentences.length; n += 1) {
    const to = n === 3 ? sentences.length : Math.min(sentences.length, from + int(rand, 3, 14));
    takes.push(takeOf(`t${n}`, sentences.slice(from, to)));
    from = to;
  }
  return { takes, answer: answerOf(rand, sentences.length, seed) };
}

// ---- the checker ----

const kindsIn = (ids, ...kinds) => new Set(ids.filter((id) => kinds.includes(WORDS[id].kind)));
const holds = (a, b) => [...a].every((x) => b.has(x));
const equal = (a, b) => a.size === b.size && holds(a, b);

function idsOfLine(takes, line) {
  const words = takes.find((t) => t.id === line.takeId).words.slice(line.firstWord, line.lastWord + 1);
  return words.map((w) => {
    const id = conceptOf.get(plain(w.text));
    return id === undefined ? -1 : id;
  });
}

/** The words of a that b holds stand there in the same order. */
function inOrder(a, b) {
  let from = 0;
  return a.filter((id) => b.includes(id)).every((id) => { const at = b.indexOf(id, from); from = at + 1; return at >= 0; });
}

/** By the rules alone: line j is line i word for word, or line i is a start of it, said just before in the same take. */
function wordForWord(edit, all, i, j) {
  const [a, b] = [all[i], all[j]];
  const start = (k) => all[k].length < b.length && edit.lines[k].takeId === edit.lines[j].takeId && all[k].every((id, n) => id === b[n]);
  return (a.length === b.length && a.every((id, n) => id === b[n])) || (j > i && Array.from({ length: j - i }, (_, n) => i + n).every(start));
}

/** Whether line j says line i again, by the promise, where the model calls it a repeat or a slip too: every word of it but the small ones, in its order. `broke`: the model called line i a slip or unfinished. */
function saysAgain(all, i, j, broke) {
  const [a, b] = [all[i], all[j]];
  const said = (ids) => ids.every((id) => WORDS[id]?.kind === 'small' || b.includes(id));
  const same = holds(kindsIn(a, 'number', 'english', 'name'), new Set(b)) && kindsIn(a, 'not').size > 0 === kindsIn(b, 'not').size > 0
    && equal(kindsIn(a, 'question'), kindsIn(b, 'question')) && (i >= all.length - 4) === (j >= all.length - 4);
  const words = (ids) => ids.filter((id) => !['small', 'not', 'question'].includes(WORDS[id].kind));
  if (!inOrder(words(a), words(b))) return false;
  return same && (said(a.filter((id) => WORDS[id].kind !== 'not')) || (broke && j > i && j <= i + 2 && said(a.filter((id) => WORDS[id].kind !== 'not'))));
}

/** The lines of an edit that left without being said by a line that stays. */
export function broken(takes, edit, answer) {
  const all = edit.lines.map((line) => idsOfLine(takes, line));
  const onlyFiller = (i) => edit.lines[i].lastWord - edit.lines[i].firstWord < 3
    && takes.find((t) => t.id === edit.lines[i].takeId).words.slice(edit.lines[i].firstWord, edit.lines[i].lastWord + 1).every((w) => FILLERS.includes(plain(w.text)));
  return edit.lines.flatMap((line, i) => {
    if (line.state !== 'out' || onlyFiller(i)) return [];
    const wasBroke = ['slip', 'unfinished'].includes(answer?.[i]?.reason);
    const { use = true, reason, sameAs } = answer?.[i] ?? {};
    const byModel = wasBroke || (!use && reason === 'repeat' && sameAs !== i && edit.lines[sameAs] !== undefined);
    const said = edit.lines.some((other, j) => other.state === 'in' && (wordForWord(edit, all, i, j) || (byModel && saysAgain(all, i, j, wasBroke))));
    return said ? [] : [i];
  });
}
