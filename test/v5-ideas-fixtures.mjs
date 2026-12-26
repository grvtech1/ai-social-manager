// Made-up stories for the Ideas tests. Invented companies and sites only.
export const NOW = Date.parse('2030-05-10T12:00:00Z');
const HOUR = 3_600_000;
export const ago = (hours) => new Date(NOW - hours * HOUR).toISOString();

export const evidence = (id, over = {}) => ({
  id, publisher: 'Acme Blog', url: `https://blog.acme.example/${id}`, title: `Page ${id}`, published_at: ago(5),
  trust_tier: 'primary', is_vendor: 0, status: 'active',
  claims: [{ text: `Page ${id}`, type: 'confirmed_fact' }], ...over,
});

export const breakdown = (over = {}) => ({
  channelFit: { value: 0.9, weight: 0.3, reason: 'r' }, freshness: { value: 1, weight: 0.1, reason: 'r' },
  evidenceStrength: { value: 0.8, weight: 0.14, reason: 'r' }, demand: { value: 0, weight: 0.12, reason: 'r' }, ...over,
});

export const topic = (id, over = {}) => ({
  id, title: `Parrot app ${id} reads menus aloud`, status: 'candidate', score: 0.7, origin: 'research', pillar: 'news', kind: 'time_sensitive',
  breakdown: breakdown(), demand: {}, evidence: [evidence(`ev-${id}`)], idea: null, daily: null, expires_at: ago(-48), created_at: ago(5), updated_at: ago(5), ...over,
});

/** Several stories with different words in the title, strongest first. */
export const NAMES = ['Parrot reads menus aloud', 'Lantern translates signboards offline', 'Kettle plans weekly meals', 'Compass explains phone bills', 'Harbor blocks spam calls', 'Meadow sorts school photos'];
export const board = () => NAMES.map((title, i) => topic(`t${i + 1}`, { title, score: 0.8 - i * 0.05, daily: { rank: i + 1, why: `AI trick viewers can use today · ${i + 2}h old` } }));
