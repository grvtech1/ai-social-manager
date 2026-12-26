// Made-up recordings and the checker of the First edit's promise. The checker stands on its own: it knows every word
// from the table below (both spellings, what kind it is) and uses nothing of src/edit.

const table = (kind, rows) => rows.split(' ').map((row) => ({ kind, spellings: row.split('|') }));
export const WORDS = [
  ...table('word', 'दुकान|dukaan पैसा|paisa गाड़ी|gaadi किताब|kitaab घर|ghar पानी|paani बिजली|bijli सपना|sapna मौसम|mausam दरवाज़ा|darwaza दोस्त|dost किसान|kisaan रास्ता|rasta चश्मा|chashma सब्ज़ी|sabzi'),
  ...table('english', 'refund invoice printer server login report policy offer delivery payment cashback update'),
  ...table('name', 'Claude Paytm Zomato Flipkart'),
  ...table('number', '5|पांच 12|बारह 13|तेरह 45 4.5 500 900'),
  ...table('not', 'nahi|नहीं never bina'),
  ...table('question', 'kyu|क्यों kaise|कैसे kab kahan'),
  ...table('small', 'को में है का की तो हाँ'),
  ...table('filler', 'haan okay yes'),
];
const FILLERS = ['haan', 'okay', 'तो', 'हाँ', 'yes'];
const conceptOf = new Map(WORDS.flatMap((w, id) => w.spellings.map((s) => [s.toLowerCase(), id])));
const plain = (text) => text.toLowerCase().replace(/\.$/, '');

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
const IDS = Object.fromEntries(['word', 'english', 'name', 'number', 'not', 'question', 'small'].map((k) => [k, idsOf(k)]));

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
  return out;
}

/** The same thing told again, changed in one of the ways he really changes it. */
function again(rand, ids) {
  const out = [...ids];
  const at = () => int(rand, 0, out.length - 1);
  const way = pick(rand, ['same', 'same', 'drop', 'add', 'number', 'not', 'question', 'english', 'word', 'broke', 'broke']);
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
  if (way === 'number' || way === 'question' || way === 'english') swap(way);
  if (way === 'word') out[at()] = pick(rand, IDS.word);
  if (way === 'broke') out.length = Math.min(out.length, int(rand, 2, 5));
  return out;
}

const spell = (rand, id) => pick(rand, WORDS[id].spellings);

/** Short, then longer, then longer without some of the first words: the middle one can say the first and then leave. */
function chain(rand) {
  const first = Array.from({ length: 5 }, () => pick(rand, IDS.word));
  const longer = [...first, ...Array.from({ length: 7 }, () => pick(rand, IDS.word))];
  return [first, longer, longer.slice(2)];
}

/** The sentences of one recording, as lists of spelled words. */
function sentencesOf(rand, twice) {
  const out = [];
  const thoughts = Array.from({ length: int(rand, 4, 12) }, () => thought(rand));
  for (const ids of thoughts) {
    out.push(ids.map((id) => spell(rand, id)));
    for (let n = int(rand, 0, 2); n > 0; n -= 1) out.push(again(rand, ids).map((id) => spell(rand, id)));
    if (rand() < 0.15) out.push(Array.from({ length: int(rand, 1, 3) }, () => pick(rand, FILLERS)));
    if (rand() < 0.05) out.push(['नहीं']);
    if (rand() < 0.15) out.push(...chain(rand).map((told) => told.map((id) => spell(rand, id))));
  }
  if (rand() < 0.5) out.push(again(rand, thoughts[0]).map((id) => spell(rand, id)));
  return twice ? out.flatMap((s) => [s, s]) : out;
}

function takeOf(id, sentences) {
  const words = [];
  let t = 0.4;
  for (const parts of sentences) {
    parts.forEach((part, i) => {
      words.push({ text: i === parts.length - 1 ? `${part}.` : part, start: Math.round(t * 100) / 100, end: Math.round((t + 0.3) * 100) / 100 });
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

/** Recording number `seed`: { takes, answer }. */
export function recording(seed) {
  const rand = seeded(seed + 1);
  const sentences = sentencesOf(rand, seed % 9 === 0);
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

function shareOf(words, said, weight) {
  const mass = words.reduce((t, id) => t + weight(id), 0);
  return mass ? words.reduce((t, id) => t + (said.includes(id) ? weight(id) : 0), 0) / mass : 1;
}

/** Whether line j says line i again, by the promise; `broke`: the model called line i a slip or unfinished. */
function saysAgain(all, i, j, weight, broke) {
  const [a, b] = [all[i], all[j]];
  const content = (ids) => ids.filter((id) => WORDS[id]?.kind !== 'small');
  const same = holds(kindsIn(a, 'number'), kindsIn(b, 'number')) && holds(kindsIn(a, 'english', 'name'), kindsIn(b, 'english', 'name'))
    && kindsIn(a, 'not').size > 0 === kindsIn(b, 'not').size > 0 && equal(kindsIn(a, 'question'), kindsIn(b, 'question'))
    && (i >= all.length - 4) === (j >= all.length - 4);
  if (!same) return false;
  const other = a.filter((id) => WORDS[id].kind === 'word');
  if (shareOf(other, b, weight) >= 0.7 - 1e-9 && shareOf(content(a), b, weight) >= 0.7 - 1e-9) return true;
  const start = a.slice(0, 8);
  return broke && j > i && j <= i + 2 && start.filter((id) => b.includes(id)).length / start.length >= 0.7 - 1e-9;
}

/** The lines of an edit that left without being said by a line that stays. */
export function broken(takes, edit, answer) {
  const all = edit.lines.map((line) => idsOfLine(takes, line));
  const count = new Map();
  for (const ids of all) for (const id of new Set(ids)) count.set(id, (count.get(id) ?? 0) + 1);
  const weight = (id) => 1 / Math.sqrt(count.get(id) ?? 1);
  const onlyFiller = (i) => edit.lines[i].lastWord - edit.lines[i].firstWord < 3
    && takes.find((t) => t.id === edit.lines[i].takeId).words.slice(edit.lines[i].firstWord, edit.lines[i].lastWord + 1).every((w) => FILLERS.includes(plain(w.text)));
  return edit.lines.flatMap((line, i) => {
    if (line.state !== 'out' || onlyFiller(i)) return [];
    const wasBroke = ['slip', 'unfinished'].includes(answer?.[i]?.reason);
    const said = edit.lines.some((other, j) => other.state === 'in' && saysAgain(all, i, j, weight, wasBroke));
    return said ? [] : [i];
  });
}
