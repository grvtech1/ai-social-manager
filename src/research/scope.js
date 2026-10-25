// What the channel covers (Settings → Research: research.scope). 'ai': AI only. 'ai_tech' (19 Oct, his ask: "AI and
// tech as well"): AI and the tech his viewers use — phones and apps, telecom and payments, cyber safety, gadgets, EVs
// and space. The newspaper tech feeds (sources marked "general") carry business and policy news too: an item from one
// is kept only when it names one of these. Words, not an AI: the same text always gets the same answer.
// Security-incident lane added 25 Oct (news-radar): security flaws that affect websites or everyday users are in scope
// even when they have no AI terms — PHP2Shell, supply-chain attacks, mass data breaches. Business gate still applies.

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

// Security incidents that affect websites or everyday users — in scope regardless of AI terms.
// Negative tests (do NOT match):
//   "game patch notes" → "patch" alone is not here; "critical patch" is (requires "critical" qualifier)
//   "a vulnerable community" → word boundary + specific collocations prevent false match on "vulnerable"
//   "exploits an opportunity" → "exploit" here requires noun/object form (the pattern matches verb forms too,
//     but "exploits an opportunity" has no CVE/website/server context; contentCategory only calls this as a
//     helper; the BUSINESS gate runs first so corporate exploit-of-opportunity headlines stay off_scope)
//   "zero-day sale" → "zero-day" is so rare outside security that the term alone is justified
//   "outage" alone (AWS/cloud) → "outage" requires "website(s)" or "server(s)" as qualifier here;
//     plain service outages go through TECH_TERMS (broadband, internet) or BUSINESS gate instead.
// Prefer the multi-outlet signal from radar.js over single keywords where possible.
// news-radar (25 Oct): original pattern plus standalone terms added after coordinator feedback:
//   vulnerabilit(y|ies) — "Critical PHP vulnerability puts 70% of websites at risk" (qualifier in between)
//   flaw               — "Widespread PHP Flaw May Cause Many Site Outages Today" (Krebs style)
//   data breach(es)?   — "Capcom confirms data breach affecting 11.7 million accounts"
//   (site|…) outage[s] — "Site Outages Today" (caused by security flaw)
//   security patch(es)?— "prepare for critical security patches"
//   0-day|zero-?day    — standalone (coordinator: "zero-day" is so specific it needs no qualifier)
// Negative tests: "game patch notes" (no "security" before patch), "character flaw" (unlikely in
//   security feeds; multi-outlet signal prevents noise from surfacing as badi khabar),
//   "Apple shares hit new high" (BUSINESS gate applied by isSecurityIncident).
export const SECURITY_INCIDENT = /\b(CVE-\d{4}-\d{4,7}|(critical|severe|high-severity) (security )?(vulnerabilit(y|ies)|flaw|bug|hole)|vulnerabilit(y|ies) (in|found in|affects?|patched|exploited)|exploit(s|ed|ing|ation) (a )?(zero-day|vulnerability|flaw|cve)|zero-?day (exploit|vulnerabilit|flaw|used|found|in the wild)|(0-day|zero-day) (vulnerabilit|flaw|attack|exploit)|remote code execution|rce exploit|emergency patch|critical (patch|update) (for|released)|security (advisory|bulletin) for|cyberattack|mass (exploit|breach|attack)|supply[ -]chain attack|website(s?) (hacked|defaced|taken (offline|down))|hospital|government (website|server)|data exfiltration|(credentials?|api keys?|passwords?) (leaked|stolen|exposed)|vulnerabilit(y|ies)|flaw|data breach(es)?|(site|server|website|web) outage[s]?|security patch(es)?|0-day|zero-?day)\b/i;

// Signals that a feature/product is available for consumers to use now: "now available", "can now",
// "rolling out", "launches". Used to distinguish ai_tool from ai_tech_news.
const AVAILABLE_NOW = /\b(can now|you can now|now available|available today|rolling out|new feature|launches?|is (here|out|live)|for (free|everyone|users)|free (for|tier|plan))\b/i;

/** A tech story: its title names the tech people use, and is not about markets, deals or regulators. */
export const isTechStory = (title) => TECH_TERMS.test(String(title ?? '')) && !BUSINESS.test(String(title ?? ''));

/**
 * A security incident that affects websites or everyday users.
 * Business gate applies first: a company's Q3 earnings release is never a security incident.
 */
export const isSecurityIncident = (title) => {
  const t = String(title ?? '');
  return SECURITY_INCIDENT.test(t) && !BUSINESS.test(t);
};

/**
 * Whether a title (with its summary, for the AI words) is about what the channel covers under `scope`.
 * D-B fix: the BUSINESS gate now applies to AI_TERMS as well — "OpenAI raises $30B" is finance news,
 * not an AI tool update, even though it mentions an AI company.
 * news-radar fix (25 Oct): security incidents that affect websites/users are in scope even without AI terms.
 */
export function inScope(title, scope = 'ai_tech', summary = '') {
  const t = String(title ?? '');
  // AI terms in title or summary, but block if the title is about business/finance/legal.
  const aiHit = AI_TERMS.test(`${t} ${summary ?? ''}`);
  if (aiHit && !BUSINESS.test(t)) return true;
  if (scope !== 'ai_tech') return false;
  // Tech/gadget items (phones, apps, broadband, etc.)
  if (isTechStory(title)) return true;
  // Security incidents that affect websites or everyday users (PHP2Shell, NorForge, Capcom)
  if (isSecurityIncident(title)) return true;
  return false;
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
  // Security incidents (CVE, breach, exploit, flaw) affecting websites or everyday users.
  // Note: AI+security titles reach the AI branch above first ("AI discovers zero-day" = ai_tech_news).
  if (isSecurityIncident(t)) return 'security_incident';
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
