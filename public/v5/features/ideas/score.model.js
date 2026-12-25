// App v5 Ideas: a story's score in words. A score is never shown as a bare number: it is Strong, Good or Weak, with the two reasons that decided it.
// Pure: the server imports the thresholds too (GET /api/topics/strong), so both count the same stories.
export const STRONG = 0.65;
export const GOOD = 0.5;

export const wordOf = (score) => {
  const n = Number(score) || 0;
  if (n >= STRONG) return 'strong';
  return n >= GOOD ? 'good' : 'weak';
};

const FOR_AT = 0.6;
const AGAINST_AT = 0.4;
const PENALTY_KEY = 'recency'; // a multiplier below 1: it counts against the story, by how much it took away

const factors = (breakdown) => Object.entries(breakdown ?? {})
  .filter(([, f]) => f && typeof f.value === 'number' && !/^no demand signal/i.test(f.reason ?? '')) // nobody looked: not a finding
  .map(([key, f]) => ({ key, value: f.value, weight: typeof f.weight === 'number' ? f.weight : 1 }));

/** { pro: key[], con: key[] }: the factors that count for and against the story, the heaviest first. */
export function sidesOf(breakdown) {
  const all = factors(breakdown);
  const pro = all.filter((f) => f.key !== PENALTY_KEY && f.value >= FOR_AT || (f.key === 'coverage' && f.value > 0))
    .sort((a, b) => b.value * b.weight - a.value * a.weight);
  const con = all.filter((f) => (f.key === PENALTY_KEY ? f.value < 1 : f.key !== 'coverage' && f.value <= AGAINST_AT))
    .sort((a, b) => (1 - b.value) * b.weight - (1 - a.value) * a.weight);
  return Object.freeze({ pro: Object.freeze(pro.map((f) => f.key)), con: Object.freeze(con.map((f) => f.key)) });
}

/** The two reasons that decided the word: for a strong or good story what carries it, for a weak one what holds it back. */
export function decidingReasons(breakdown, word) {
  const { pro, con } = sidesOf(breakdown);
  const first = word === 'weak' ? con.map((key) => ({ key, good: false })) : pro.map((key) => ({ key, good: true }));
  const second = word === 'weak' ? pro.map((key) => ({ key, good: true })) : con.map((key) => ({ key, good: false }));
  return Object.freeze([...first, ...second].slice(0, 2));
}
