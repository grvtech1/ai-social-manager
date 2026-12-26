// The numbers in a stretch of words, however they are said or written: "5,000", "5000", "paanch hazaar", "five thousand",
// "5.6" and "5 point 6", "1.5 lakh" and "dedh lakh". For telling whether he said the script's number (meaning.js). Pure.

const HINDI = 'ek do tin char panch che sat ath nau das gyarah barah terah chaudah pandrah solah satrah atharah unis bis ikis bais teis chaubis pachis chabis satais athais untis tis iktis batis taintis chauntis paintis chatis saintis adtis untalis chalis iktalis bayalis taintalis chauvalis paintalis chiyalis saintalis adtalis unchas pachas ikyavan bavan tirpan chauvan pachpan chapan satavan athavan unsath sath iksath basath tirsath chausath painsath chiyasath sadsath adsath unhatar satar ikhatar bahatar tihatar chauhatar pachatar chihatar satahatar athahatar unasi asi ikyasi bayasi tirasi chaurasi pachasi chiyasi satasi athasi navasi nabe ikyanve banve tiranve chauranve pachanve chiyanve satanve athanve ninyanve'.split(' '); // hinglish-ok: number words he says, not UI text
const ENGLISH = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const ENGLISH_TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

/** One spelling per word: long vowels, doubled letters and "chh" made short ("pachchees", "pacchis" -> "pachis"). */
const SPELT = new Map(); // a word -> its one spelling (no import here: this file is also served to the browser)
const spell = (t) => {
  if (!SPELT.has(t)) SPELT.set(t, t.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/([a-z])\1+/g, '$1').replace(/chh/g, 'ch').replace(/(?:ch)+/g, 'ch').replace(/w/g, 'v').replace(/z/g, 'j'));
  return SPELT.get(t);
};

const WORDS = new Map([
  ...HINDI.map((w, i) => [w, i + 1]), ['chah', 6], ['cha', 6], ['das', 10], ['jero', 0], ['shunya', 0], ['dedh', 1.5], ['dhai', 2.5], // hinglish-ok: number words he says, not UI text
  ...ENGLISH.map((w, i) => [spell(w), i + 1]), ...ENGLISH_TENS.map((w, i) => [spell(w), (i + 2) * 10]),
]);
const SCALES = new Map([['sau', 100], ['hundred', 100], ['hajar', 1e3], ['thousand', 1e3], ['lakh', 1e5], ['lac', 1e5], ['lakhs', 1e5], ['milion', 1e6], ['crore', 1e7], ['crores', 1e7], ['karod', 1e7], ['karor', 1e7], ['bilion', 1e9], ['arab', 1e9]]); // hinglish-ok: number words he says, not UI text
// These are numbers only beside another one: "ek" (a), "do" (give), "one", "saath" (with); and "chah" (want), never "chhah".
const LONELY = new Set(['ek', 'do', 'one', 'sath']); // hinglish-ok: number words he says, not UI text
const PARTS = new Map([['sadhe', 0.5], ['sava', 0.25], ['paune', -0.25]]); // hinglish-ok: a half or a quarter more, a quarter less, as he says them
const SUFFIX = { k: 1e3, l: 1e5, m: 1e6, cr: 1e7, x: 1 };
const BREATH = 0.8; // s: a number is said in one breath

/** What one token is in a number: { n, text } | { scale } | { part } | { point: true }, or null. */
function pieceOf(t) {
  const digits = /^(\d+(?:\.\d+)?)(k|l|m|cr|x)?$/.exec(t);
  if (digits) return { n: Number(digits[1]) * (SUFFIX[digits[2]] ?? 1), text: digits[1].replace('.', ''), digit: true };
  if (t === 'point') return { point: true };
  const w = spell(t);
  if (PARTS.has(w)) return { part: PARTS.get(w) };
  if (SCALES.has(w)) return { scale: SCALES.get(w) };
  return WORDS.has(w) ? { n: WORDS.get(w), text: String(WORDS.get(w)).replace('.', ''), lonely: LONELY.has(w) || t === 'chah' } : null;
}

/** Is this token a number by itself? */
export const isNumberWord = (t) => { const p = pieceOf(t); return p !== null && !p.point && !p.lonely && !p.part; };

/** Digits a transcript wrote as one word come as several tokens with one time: "5,000" is "5" "000". */
function groupedPieces(words, from, to) {
  const out = [];
  for (let i = from; i <= to; i += 1) {
    const last = out[out.length - 1];
    const w = words[i];
    const sameWord = last && last.i1 === i - 1 && words[i - 1].s === w.s && words[i - 1].e === w.e;
    if (sameWord && last.piece?.digit && /^\d{2,3}$/.test(w.t) && /^\d+$/.test(last.raw) && (/^\d{3}$/.test(w.t) || /^\d{3}$/.test(words[i + 1]?.t ?? ''))) {
      const raw = last.raw + w.t;
      out[out.length - 1] = { ...last, raw, i1: i, piece: { n: Number(raw), text: raw, digit: true } };
    } else out.push({ i0: i, i1: i, raw: w.t, piece: pieceOf(w.t) });
  }
  return out;
}

/** The pieces that follow one another in one breath; a lonely word or a "point" only beside another piece. */
function runsOf(pieces, words) {
  const runs = [];
  let open = [];
  const close = () => {
    while (open.length && (open[0].piece.point || (open[0].piece.lonely && !open[1]?.piece.scale && !open[1]?.piece.point))) open = open.slice(1);
    while (open.length && (open.at(-1).piece.point || open.at(-1).piece.part || (open.length > 1 && open.at(-1).piece.lonely && !open.at(-2).piece.point))) open = open.slice(0, -1);
    if (open.length) runs.push(open);
    open = [];
  };
  for (const p of pieces) {
    const last = open.at(-1);
    if (!p.piece || (last && words[p.i0].s - words[last.i1].e > BREATH)) close();
    if (p.piece) open = [...open, p];
  }
  close();
  return runs;
}

/** One run read as its numbers: "teen lakh bees hazaar" is one, "500 900" two. */
function valuesOf(run) {
  const out = [];
  let cur = null;
  let more = null; // "saadhe", "sawa", "paune": waits for its number
  const close = () => { if (cur) out.push({ value: cur.total + (cur.part ?? 0), digits: cur.scale ? null : cur.digits, i0: cur.i0, i1: cur.i1 }); cur = null; };
  for (const { piece, i0, i1 } of run) {
    if (piece.part) { close(); more = { part: piece.part, i0 }; continue; }
    if (piece.point) { if (cur) cur = { ...cur, i1, point: '' }; continue; }
    if (piece.scale) {
      const base = cur ?? { total: 0, part: more ? 1 + more.part : null, i0: more?.i0 ?? i0, digits: '' };
      more = null;
      if (piece.scale === 100) cur = { ...base, i1, part: (base.part ?? 1) * 100, scale: 100, point: undefined, tens: false };
      else cur = { ...base, i1, total: base.total + (base.part ?? 1) * piece.scale, part: null, scale: piece.scale, point: undefined, tens: false };
      continue;
    }
    const joins = cur && (cur.point !== undefined || (cur.scale && piece.n < cur.scale && (cur.part === null || cur.scale === 100)) || (cur.tens && piece.n < 10 && !piece.digit));
    const tens = !piece.digit && piece.n >= 20 && piece.n % 10 === 0; // "ninety" may go on with "nine"
    if (!joins) { close(); cur = more ? { total: 0, part: piece.n + more.part, i0: more.i0, i1, digits: null, tens: false } : { total: 0, part: piece.n, i0, i1, digits: piece.text, tens }; more = null; continue; }
    if (cur.point !== undefined) { const point = cur.point + piece.text; cur = { ...cur, i1, point, part: Number(`${Math.trunc(cur.part)}.${point}`), digits: cur.digits + piece.text }; }
    else cur = { ...cur, i1, part: (cur.part ?? 0) + piece.n, digits: cur.digits + piece.text, tens, scale: cur.scale === 100 ? 1 : cur.scale };
  }
  close();
  return out;
}

/**
 * The numbers said in words[from..to] ([{ t (token), s, e }]): [{ value, digits, i0, i1 }], in order. A run of several
 * read digit by digit ("20 26", "98765 43210") also carries `run`: { digits, i0, i1 }, the digits of all of them together.
 */
export function numbersIn(words, from = 0, to = words.length - 1) {
  return runsOf(groupedPieces(words, from, to), words).flatMap((run) => {
    const values = valuesOf(run);
    if (values.length < 2 || values.some((v) => v.digits === null)) return values;
    const whole = { digits: values.map((v) => v.digits).join(''), i0: values[0].i0, i1: values.at(-1).i1 };
    return values.map((v) => ({ ...v, run: whole }));
  });
}
