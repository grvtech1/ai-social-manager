// Stories, not single articles (news radar, 25 Oct 2026). Meta Muse, OpenAI Dots and Claude Duet were collected but never
// surfaced: titles worded differently ("Meta's cute, creepy Muse AI agent", "Muse Wonder AI models", "Welcome Muse Spark
// Open") never matched by words, so each article was its own topic, scored alone, under the cutoff, and expired unseen.
// Here an article is keyed by the product it is about (Muse, Dots, Claude Duet); a story is the articles about one
// product, with its sub-events (launch, model, incident, milestone, availability), its theme, its trusted outlets, and
// whether it is a big story: a personal-AI-agent launch covered by 3+ trusted outlets within 48 hours.

// Companies: they make products, they are not one ("OpenAI launches Dots" is about Dots).
const COMPANIES = new Map(['Meta', 'OpenAI', 'Anthropic', 'Google', 'Microsoft', 'Apple', 'Amazon', 'NVIDIA', 'xAI', 'DeepSeek', 'Samsung',
  'Perplexity', 'Mistral', 'Alibaba', 'Baidu', 'ByteDance', 'Adobe', 'Intel', 'AMD', 'Qualcomm', 'IBM', 'Salesforce', 'Oracle', 'Tesla',
  'Netflix', 'Spotify', 'Reliance', 'Jio', 'Airtel', 'Tata', 'Infosys', 'Flipkart', 'Paytm', 'Zomato', 'Swiggy', 'Cloudflare'].map((c) => [c.toLowerCase(), c]));
// Platforms and model brands too big to be a story alone: "Claude Duet" is a story, "Claude" or "ChatGPT" is every week.
const BRANDS = new Set(['claude', 'gemini', 'chatgpt', 'gpt', 'copilot', 'llama', 'grok', 'siri', 'alexa', 'bard', 'whatsapp', 'instagram',
  'facebook', 'youtube', 'android', 'iphone', 'ipad', 'ios', 'windows', 'chrome', 'gmail', 'pixel', 'galaxy', 'office', 'teams', 'x']);
// Capitalised words that name no product: headline openers, kinds of things, places, events, days.
const GENERIC = new Set(`a an the all how why what when where who which this that these those here there it its is are was can will your you we our my i
  after before with for on in at to of and or but by from as into over vs plus just yes no not one two new latest breaking exclusive report review
  hands-on hands watch meet welcome introducing inside first top best update updates news today week ai agi llm llms api apps app agent agents model
  models chatbot chatbots assistant open pro max mini ultra lite beta web online mobile desktop pc mac linux cloud data security privacy cyber tech
  technology startup startups company companies researchers study opinion analysis explained guide tutorial how-to devday wwdc keynote event india
  indian us usa uk eu europe european china chinese japan world global ceo founder monday tuesday wednesday thursday friday saturday sunday
  january february march april may june july august september october november december photos video videos image images`.split(/\s+/));

const STARTERS = /^(?:introducing|meet|welcome|say hello to|hello,?)\s+(.+)$/i;
const SPECIAL = (w) => /^[A-Z]{2,}\d*$/.test(w) || /^[a-z]+[A-Z]\w*$/.test(w) || /^[A-Z][a-z]+[A-Z]\w*$/.test(w) || /^[A-Za-z]+\d\w*$/.test(w);
const capital = (w) => /^[A-Z]/.test(w);
const norm = (w) => w.toLowerCase().replace(/['’]s$/, '');

function tokens(title) {
  return String(title ?? '').split(/\s+/).filter(Boolean).map((raw) => {
    const word = raw.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}'’-]+$/u, '');
    return { word: word.replace(/['’]s$/, ''), possessive: /['’]s$/.test(word), ends: /[,:;!?.)\]–—]$/.test(raw) || /['’]s$/.test(word) };
  }).filter((t) => t.word);
}

// A Title Case headline capitalises every word, so only real names count there: companies, brands, PHP, iPad, PHP2Shell.
const titleCase = (toks) => toks.filter((t) => t.word.length > 3 && !capital(t.word)).length === 0 && toks.filter((t) => capital(t.word)).length >= 4;

/** The product phrases of a title, in order: [{ words, company }]. */
function phrases(title, known) {
  const toks = tokens(title);
  const tc = titleCase(toks);
  const named = (t, i) => {
    const n = norm(t.word);
    if (GENERIC.has(n)) return false;
    if (COMPANIES.has(n) || BRANDS.has(n) || known.has(n) || SPECIAL(t.word)) return true;
    if (tc || !capital(t.word)) return false;
    // A sentence-case headline capitalises its first word anyway: it is a name when a comma or a second name follows.
    return i > 0 || t.ends || (toks[1] && capital(toks[1].word) && !GENERIC.has(norm(toks[1].word)));
  };
  const out = [];
  let run = [];
  const close = () => {
    if (run.length) out.push(run);
    run = [];
  };
  toks.forEach((t, i) => {
    if (!named(t, i)) return close();
    run.push(t.word);
    if (t.ends) close();
  });
  close();
  return out.map((words) => {
    let company = null;
    while (words.length && COMPANIES.has(norm(words[0]))) company = COMPANIES.get(norm(words.shift()));
    return { words, company };
  });
}

/**
 * The product a title is about: { key, product, company } (key is lower case: "muse", "dots", "claude duet"), or null when
 * it names none (a big brand alone, a company alone, a general headline). `known`: story keys already open, so a
 * follow-up that starts with the name ("Muse, Meta's new AI agent, …") finds its story.
 */
export function productOf(title, { publisher = null, known = new Set() } = {}) {
  const lead = String(title ?? '').match(STARTERS);
  const found = [];
  if (lead) {
    const words = tokens(lead[1]);
    const cut = words.findIndex((t) => t.ends);
    const name = words.slice(0, cut >= 0 ? cut + 1 : 3).map((t) => t.word).filter((w) => !GENERIC.has(norm(w)));
    if (name.length) found.push({ words: name, company: null });
  }
  found.push(...phrases(title, known));
  const companies = phrases(title, new Set()).map((p) => p.company).filter(Boolean);
  const titleCompany = companies[0] ?? null;
  const candidates = [];
  for (const { words, company } of found) {
    const head = norm(words[0] ?? '');
    if (!head) continue;
    const brand = BRANDS.has(head);
    if (brand && !words[1]) continue;
    const key = brand ? `${head} ${norm(words[1])}` : head;
    const product = brand ? `${words[0]} ${words[1]}` : words[0];
    candidates.push({ key, product, company: company ?? titleCompany ?? COMPANIES.get(String(publisher ?? '').toLowerCase()) ?? null });
  }
  if (!candidates.length) return null;
  return candidates.find((c) => known.has(c.key)) ?? candidates[0];
}

// What happened, in this article: the sub-event of its story. The first that fits, in this order.
const EVENTS = [
  ['incident', /\b(?:paus(?:es|ed|ing)|privacy|leak\w*|expos\w*|breach\w*|bugs?|outage|lawsuit|sued|bans?|banned|recall\w*|backlash|investigat\w*|found .{0,30}\b(?:chats|data)\b)/i],
  ['milestone', /\b(?:\d[\d,.]*\s*(?:million|m|crore|lakh|k|billion)\b.{0,20}\b(?:downloads|users|installs|signups)|downloads|crosses|tops \d|hits \d)/i],
  ['availability', /\b(?:india|not available|isn['’]t available|unavailable|expands? to|arrives in|now available in|coming to)\b/i],
  ['model', /\b(?:models?|open-weight|weights|llms?|benchmarks?|multimodal|parameters)\b/i],
  ['launch', /\b(?:launch(?:es|ed)?|unveil\w*|introduc\w*|debut\w*|announc\w*|releas\w*|rolls? out|hands-on|first look|meet|welcome|new)\b/i],
];
/** The sub-event an article reports: launch, model, incident, milestone, availability, or update. */
export function eventOf(title) {
  return EVENTS.find(([, re]) => re.test(String(title ?? '')))?.[0] ?? 'update';
}

// A personal AI agent: an assistant that acts for the user (books, buys, keeps working without prompts).
const PERSONAL_AGENT = /\b(?:ai agents?|agent app|agentic|personal (?:ai )?agents?|always-on|without (?:user )?prompts|keeps? (?:working|running)|run(?:s)? your errands|works? (?:alongside|for) you|on your behalf|books, buys)\b/i;
export const BIG_STORY_OUTLETS = 3;
export const BIG_STORY_HOURS = 48;
const LANES = ['personal AI agents'];

const trustedOf = (e) => (e.trust_tier === 'primary' || e.trust_tier === 'reputable') && !e.is_vendor && (!e.status || e.status === 'active' || e.status === 'changed');

/** The most distinct trusted outlets that reported it within one 48-hour window: { outlets, from, to }. */
function busiestWindow(evidence) {
  const dated = evidence.filter((e) => trustedOf(e) && e.published_at && !Number.isNaN(Date.parse(e.published_at))).sort((a, b) => a.published_at.localeCompare(b.published_at));
  let best = { outlets: 0, from: null, to: null };
  for (let i = 0; i < dated.length; i += 1) {
    const start = Date.parse(dated[i].published_at);
    const inside = dated.filter((e) => Date.parse(e.published_at) >= start && Date.parse(e.published_at) - start <= BIG_STORY_HOURS * 3_600_000);
    const outlets = new Set(inside.map((e) => e.publisher)).size;
    if (outlets > best.outlets) best = { outlets, from: inside[0].published_at, to: inside.at(-1).published_at };
  }
  return best;
}

const mostCommon = (values) => {
  const n = new Map();
  for (const v of values) if (v) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/**
 * The story of a set of articles (evidence rows): { key, label, company, events: { type: [{ id, title, publisher }] }, theme,
 * trustedOutlets, articles, bigStory: { lane, outlets, from, to } | null }. key is null when they name no product.
 */
export function storyOf(evidence, { known = new Set() } = {}) {
  const read = evidence.map((e) => ({ e, p: productOf(e.title, { publisher: e.publisher, known }) }));
  const key = mostCommon(read.map((r) => r.p?.key));
  const mine = read.filter((r) => r.p?.key === key);
  const company = mostCommon(mine.map((r) => r.p.company));
  const product = mine.map((r) => r.p.product).find((p) => /[A-Z]/.test(p)) ?? mine[0]?.p.product ?? null;
  const label = !key ? null : !company || BRANDS.has(key.split(' ')[0]) ? product : `${company} ${product}`;
  const events = {};
  for (const e of evidence) {
    const type = eventOf(e.title);
    (events[type] ??= []).push({ id: e.id ?? null, title: String(e.title ?? '').slice(0, 160), publisher: e.publisher ?? null });
  }
  for (const type of Object.keys(events)) events[type] = events[type].slice(0, 6);
  const theme = events.launch && evidence.some((e) => PERSONAL_AGENT.test(`${e.title ?? ''} ${e.summary ?? ''}`)) ? LANES[0] : null;
  const trustedOutlets = new Set(evidence.filter(trustedOf).map((e) => e.publisher)).size;
  const window = busiestWindow(evidence);
  const bigStory = key && theme && events.launch && window.outlets >= BIG_STORY_OUTLETS ? { lane: theme, outlets: window.outlets, from: window.from, to: window.to } : null;
  return { key, label, company, events, theme, trustedOutlets, articles: evidence.length, bigStory };
}
