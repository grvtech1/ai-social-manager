// What the channel covers (Settings → Research: research.scope). 'ai': AI only. 'ai_tech' (19 Oct, his ask: "AI and
// tech as well"): AI and the tech his viewers use — phones and apps, telecom and payments, cyber safety, gadgets, EVs
// and space. The newspaper tech feeds (sources marked "general") carry business and policy news too: an item from one
// is kept only when it names one of these. Words, not an AI: the same text always gets the same answer.

export const SCOPES = ['ai', 'ai_tech'];

// "Agent" alone is as often a game character, a travel agent or a spy (20 Oct, Google News: "Valorant Agent Hush"):
// only its AI forms count, and "AI agent" is AI by "ai" already. "Diffusion" and "transformer" count as model names.
export const AI_TERMS = /\b(ai|a\.i\.|artificial intelligence|gen ?ai|gpt(-?\d[\w.]*)?|chatgpt|openai|gemini|claude|anthropic|copilot|llms?|language models?|deepmind|llama|meta ai|mistral|perplexity|grok|xai|midjourney|sora|veo|notebooklm|chatbots?|agent mode|(coding|browser|computer[- ]use) agents?|agentic|machine learning|deep learning|generative|nvidia|hugging ?face|deepseek|qwen|neural|stable diffusion|diffusion models?|transformer models?)\b/i;

export const TECH_TERMS = /(₹\s?\d[\d,]*\s*(plan|recharge))|\b(smart ?phones?|phones?|mobiles?|iphone|ipad|android|ios \d+|pixel|galaxy|samsung|oneplus|xiaomi|redmi|poco|vivo|oppo|realme|motorola|nothing phone|apple|google|microsoft|windows|mac ?os|whatsapp|instagram|facebook|youtube|telegram|netflix|spotify|apps?|software update|laptops?|tablets?|smart ?watch(es)?|wearables?|fitbit|earbuds|headphones|smart ?tvs?|gadgets?|5g|6g|jio|airtel|bsnl|telecom|recharge|broadband|wi-?fi|internet|satellite|starlink|upi|paytm|phonepe|google pay|digital payments?|cyber\w*|scams?|fraud|phishing|hack(s|ed|ers?|ing)?|malware|ransomware|data breach|data leak|privacy|passwords?|otps?|chips?|processors?|semiconductors?|snapdragon|mediatek|electric vehicles?|evs?|tesla|spacex|isro|nasa|robots?|drones?|gaming|playstation|xbox|nintendo|browsers?|chrome|vpns?)\b/i;

// Markets, deals, funding, regulators, results: news about companies, not about the tech people use (19 Oct, on the
// day's feeds: "Netflix … ahead of third-quarter report", "Microsoft pulls out of UK data centre deal").
// ("deals" and "in stock" stay: a festival deal on a phone is news his viewers use.)
// Exported so collector.js applies it to every feed, not only general ones (24 Oct). Words that are also everyday
// product verbs count only in their money or company form: "raises $2B" (not "raises the bar"), "shares fell" (not
// "Samsung shares its roadmap"), "board of directors" (not "across the board"), "CEO steps down" (not "Google's CEO
// shows Gemini"), "7% stake", "spectrum auction", "third-quarter".
export const BUSINESS = /\b(ipo|shareholders?|shares? (fell|rose|price|jump\w*|surg\w*|slump\w*|drop\w*|plung\w*|soar\w*|tumbl\w*|gain\w*|climb\w*|slid\w*)|share price|stocks|stock (market|investing|exchange|price|holds|rises|falls|jumps|surges|slips|drops|gains|soars|tumbles)|investors?|funding|rais(es|ed|ing) (\$|₹|rs\.? ?|usd ?|inr ?|€|£)?\d[\d,.]*|valuation|revenues?|profits?|losses|earnings|(first|second|third|fourth|fiscal|financial)[- ]quarter|quarterly (results|earnings|profit|revenue|report)|q[1-4] (results|earnings|revenue|profit)|acquir\w*|mergers?|(equity|minority|majority|controlling) stake|\d+(\.\d+)? ?% stake|stake (in|sale)|regulators?|antitrust|lawsuits?|sues|court|layoffs?|ceo (steps down|resigns|quits|exits|is fired|fired|ousted|appointed|named)|new ceo|board (of directors|meeting|members?)|boardroom|data ?cent(er|re)s?|spectrum (auction|sale|allocation|bid|pricing))\b/i;

// How-to language: a tip, workaround or hidden feature — Category 4 items. Used by contentCategory
// and by keepsItem to identify howto-tagged feeds.
export const HOWTO_TERMS = /\b(how[ -]?to|tips?|tricks?|hacks?|workarounds?|hidden (feature|setting|trick)?|shortcuts?|fix\b|free[ -]?up|speed[ -]?up|battery (tip|hack|sav\w*)|disable\b|enable\b)\b/i;

// Signals that a feature/product is available for consumers to use now: "now available", "can now",
// "rolling out", "launches". Used to distinguish ai_tool from ai_tech_news.
const AVAILABLE_NOW = /\b(can now|you can now|now available|available today|rolling out|new feature|launches?|is (here|out|live)|for (free|everyone|users)|free (for|tier|plan))\b/i;

/** A tech story: its title names the tech people use, and is not about markets, deals or regulators. */
export const isTechStory = (title) => TECH_TERMS.test(String(title ?? '')) && !BUSINESS.test(String(title ?? ''));

/**
 * Whether a title (with its summary, for the AI words) is about what the channel covers under `scope`.
 * D-B fix: the BUSINESS gate now applies to AI_TERMS as well — "OpenAI raises $30B" is finance news,
 * not an AI tool update, even though it mentions an AI company.
 */
export function inScope(title, scope = 'ai_tech', summary = '') {
  const t = String(title ?? '');
  // AI terms in title or summary, but block if the title is about business/finance/legal.
  const aiHit = AI_TERMS.test(`${t} ${summary ?? ''}`);
  return (aiHit && !BUSINESS.test(t)) || (scope === 'ai_tech' && isTechStory(title));
}

/**
 * Which of the 4 content categories an item belongs to, or 'off_scope' if it should not become a topic.
 * @param {string} title
 * @param {string} [summary]
 * @param {string[]} [sourceTopics] - the source's topics array (e.g. ['howto'] for XDA/HTG)
 */
export function contentCategory(title, summary = '', sourceTopics = []) {
  const t = String(title ?? '');
  const combined = `${t} ${summary ?? ''}`;
  // Business/finance items are always off_scope regardless of AI or tech terms.
  if (BUSINESS.test(t)) return 'off_scope';
  // Workaround: explicit howto source tag or how-to language in the title.
  if (sourceTopics.includes('howto') || HOWTO_TERMS.test(t)) return 'workaround';
  // AI content: available-now signal → ai_tool (something a user can act on today), else ai_tech_news.
  if (AI_TERMS.test(combined)) return AVAILABLE_NOW.test(t) ? 'ai_tool' : 'ai_tech_news';
  // Tech/gadget (phone/device/telecom news not covered by AI terms above).
  if (TECH_TERMS.test(t)) return 'tech_gadget';
  return 'off_scope';
}

/**
 * Derives India availability from an evidence list's pricing and regions fields.
 * @param {Array<{regions?: string|null, pricing?: string|null, title?: string, summary?: string}>} evidenceList
 * @returns {{ india: 'available'|'not_stated'|'not_in_india', indiaPrice?: string }}
 */
export function indiaSignal(evidenceList) {
  const NOT_IN_INDIA = /\b(US only|U\.S\. only|United States only|North America only|EU only|Europe only|not available in India|US and Canada only)\b/i;
  const INDIA = /[₹]|\b(India[n]?|Rs\.\s*\d|rupees?)\b/i;
  for (const ev of (evidenceList ?? [])) {
    const text = `${ev.regions ?? ''} ${ev.pricing ?? ''} ${ev.title ?? ''} ${ev.summary ?? ''}`;
    const priceMatch = text.match(/₹\s*[\d,]+/);
    if (INDIA.test(text)) {
      return { india: 'available', ...(priceMatch ? { indiaPrice: priceMatch[0].replace(/\s/, '') } : {}) };
    }
    if (NOT_IN_INDIA.test(text)) return { india: 'not_in_india' };
  }
  return { india: 'not_stated' };
}

/** The badge of a news post: AI NEWS when it is about AI, else TECH NEWS. */
export const newsBadge = (title) => (AI_TERMS.test(String(title ?? '')) ? 'AI NEWS' : 'TECH NEWS');
