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
const BUSINESS = /\b(ipo|shares|share price|stocks|stock (market|investing|exchange|price|holds|rises|falls|jumps|surges|slips|drops|gains|soars|tumbles)|investors?|funding|raises?|raised|valuation|revenues?|profits?|losses|earnings|quarter|acquir\w*|mergers?|stake|regulators?|antitrust|lawsuits?|sues|court|layoffs?|ceos?|board|data ?cent(er|re)s?|spectrum)\b/i;

/** A tech story: its title names the tech people use, and is not about markets, deals or regulators. */
export const isTechStory = (title) => TECH_TERMS.test(String(title ?? '')) && !BUSINESS.test(String(title ?? ''));

/** Whether a title (with its summary, for the AI words) is about what the channel covers under `scope`. */
export function inScope(title, scope = 'ai_tech', summary = '') {
  return AI_TERMS.test(`${title ?? ''} ${summary ?? ''}`) || (scope === 'ai_tech' && isTechStory(title));
}

/** The badge of a news post: AI NEWS when it is about AI, else TECH NEWS. */
export const newsBadge = (title) => (AI_TERMS.test(String(title ?? '')) ? 'AI NEWS' : 'TECH NEWS');
