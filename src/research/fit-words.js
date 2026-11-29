// Channel-fit word lists for @aipop_up (AI-first Hinglish tech channel for Indian viewers).
// Ported from throwaway script C:\tmp\news-fit\fit-rules.mjs into a tested module.
// Rules: words only (no network, no DB), same input → same answer.

// ── AI terms ─────────────────────────────────────────────────────────────────

// AI products his videos use that the shared AI_TERMS in scope.js misses.
export const AI_EXTRA = /\b(kimi|sarvam|krutrim|moonshot ai|cursor ai|windsurf|elevenlabs|suno|kling|ideogram|ollama|lm studio|apple intelligence|nano banana|imagen|codex|claude code|gemini (live|nano|tasks)|meta'?s muse|muse (ai|agent|avatar|app))\b/i;

// Real AI terms: AI_TERMS from scope.js minus brand-only names (nvidia, samsung, etc.)
// that alone should not put a title in an AI lane (they need a genuine AI concept next to them).
// A title is "AI" only when it has an AI concept, not just a hardware vendor.
export const REAL_AI = /\b(ai\b|a\.i\.|artificial intelligence|gen[- ]?ai|gpt(-?\d[\w.]*)?|chatgpt|openai|gemini|claude|anthropic|copilot|llms?|language models?|deepmind|llama|meta ai|mistral|perplexity|grok|xai|midjourney|sora|veo|notebooklm|chatbots?|agent mode|(coding|browser|computer[- ]use) agents?|agentic|machine learning|deep learning|generative|hugging ?face|deepseek|qwen|neural|stable diffusion|diffusion models?|transformer models?)\b/i;

// Hardware/vendor brand names that alone are NOT sufficient to classify a topic as AI.
// They need a real AI term (from REAL_AI or AI_EXTRA) alongside them.
export const VENDOR_BRANDS = /\b(nvidia|samsung|microsoft|apple|google|meta\b|amazon|qualcomm|amd|intel)\b/i;

// ── Lane-trigger word lists ───────────────────────────────────────────────────

export const TRICK = /\b(how[ -]?to|\d+ (tips?|tricks?)|tips? (for|to|on)|tricks? (for|to)|workarounds?|hidden (features?|settings?|tricks?|menus?|modes?|options?)|secret (features?|settings?|tricks?)|settings?|shortcuts?|prompts?|prompting|custom instructions|step[- ]by[- ]step|guide|here'?s how|ways to|turn (on|off)|enable|disable|set ?up|free (tier|plan|access|trial)|without paying|stop (it|ai|chatgpt|gemini|claude) from|told (gemini|chatgpt|claude))\b/i;

export const USE = /\b(students?|study|studying|exams?|homework|teachers?|schools?|college|resume|interview|office|excel|spreadsheets?|docs|gmail|emails?|whatsapp|pdfs?|notes|presentations?|slides|travel|trip|shopping|health|doctor|money|budget|tax|farmers?|small business|photos?|voice|translat\w*|hindi|meetings?|summar\w*|learn(ing)?|kids|parents|phone|android|laptop|tasks?|workflows?)\b/i;

export const AVAILABLE = /\b(can now|you can now|now available|available (today|now|in india|for free)|rolling out|rolls out|new feature|is (here|out|live)|for (free|everyone|all users)|free (for|tier|plan)|arrives?|lets? (you|users))\b/i;

export const IMPACT = /₹|\b(limits?|free users|paid users|subscribers?|pric(e|es|ing)|plans?|for users|users (can|will|get|lose)|in india|rupees?|charge (you|users)|paywall|pay for|for free)\b/i;

export const SAFETY = /\b(scams?|fraud|phishing|fake|privacy|private (messages|chats|data)|data leak|leak(s|ed)? (data|chats|messages)|passwords?|banking|deepfakes?|voice clon\w*|impersonat\w*|malware|steal\w*|hack(ed|ers?)|warn\w*|exposed|sabotage|spy|spied|surveillance)\b/i;

export const LAUNCH = /\b(gpt-?\d[\w.]*|gemini \d[\w.]*|claude (opus|sonnet|haiku|fable|mythos)[\w. ]*|llama \d|grok \d|deepseek[- ]?v?\d|qwen ?\d|kimi k\d|new model|frontier model|announces|unveils|introduc\w+|releases?|launch(es|ed)?)\b/i;

export const BIG_LAB = /\b(openai|gpt[-.0-9]*|chatgpt|google|gemini|deepmind|anthropic|claude|meta|microsoft|copilot|xai|grok|deepseek|alibaba|qwen|moonshot|kimi|sarvam|nvidia|apple|samsung|mistral|perplexity)\b/i;

export const LEGAL = /\b(lawsuits?|sues|countersu\w*|court|trade secrets|antitrust|investors?|funding|valuation)\b/i;

export const DEV = /\b(sdk|apis?|developers?|evals?|evaluations?|fine[- ]tun\w*|inference|kernels?|benchmarks?|mcp|deploy\w*|modernization|enterprises?|open[- ]source models?)\b/i;

export const SAFETY_STRONG = /\b(theft|malware|hack(ed|ers?)?|breach\w*|steal\w*|spy\w*|stolen|leak(s|ed)?)\b/i;

export const INDUSTRY = /\b(enterprises?|b2b|investors?|startups?|funding|chief scientist|executives?|polic(y|ies)|regulat\w*|lawsuits?|sues|countersu\w*|court|trade secrets|antitrust|congress|senate|parliament|data ?cent(er|re)s?|chips?|gpus?|sovereign|partnerships?|partners with|contracts?|governments?|defen[cs]e|military|organization|fans|league|stadium|customers?|case study|markets?|industry|workforce|layoffs?|researchers?|paper|benchmarks?|cloud|infrastructure|developers?|sdk|api|open[- ]source model|fine[- ]tun\w*|inference|kernels?|scaling|compute)\b/i;

// ── Off-channel triggers ──────────────────────────────────────────────────────

// Hacker News marks an old article "(2020)" at the end of the title.
export const OLD_YEAR = /\((19|20)\d\d\)\s*$/;

export const DEALS_X = /\b(deals?|discounts?|\d+% off|[$₹]\s?[\d,.]+\s+off|price cut|coupons?|freebies|sale\b|price drop|drops? to (just )?[$₹]|for just [$₹]|lowest price|black friday|cyber monday|prime day|save (up to )?[$₹\d]|gift card|bargain|on sale|bundle)/i;

export const ENTERTAINMENT = /\b(tv shows?|the show|season \d|episodes?|movies?|films?|trailer|actors?|actress|star of|box office|harry potter|marvel|star wars|anime|album|concert|celebrit\w*|prime video|peacock|hbo|disney\+?|leaving (netflix|streaming)|to watch this weekend)\b/i;

export const ODDITY = /\b(earthquakes?|tsunami|volcano\w*|hurricane|wildfire|fish|tilapia|sharks?|whales?|species|dinosaurs?|fossils?|animals?|birds?|insects?|bacteria|jawed|monsters?|archaeolog\w*|ancient|mummy|skull|feynman|history of)\b/i;

export const HOME = /\b(stains?|shower|bathroom|kitchen|laundry|cleaning|recipes?|cook(ing)?|garden(ing)?|lawn|furniture|mattress|grout|mold|odou?r|thermostat|outdoor lighting|treadmill|kindle)\b/i;

export const DEV_ESOTERIC = /\b(lua|haskell|rust|golang|zig|elixir|lisp|ocaml|fortran|cobol|compilers?|query language|sql|postgres(ql)?|sqlite|kernel|assembly|emacs|vim|regex|parsers?|type system|monads?|wasm|webassembly|fpga|risc-v|self-hosted|homelab|nas|docker|kubernetes|vaultwarden|immich|proxmox|esp32|arduino|raspberry pi|ssd|heatsink|gpu memory|linux distro)\b/i;

// ── Modifier triggers ─────────────────────────────────────────────────────────

export const FIRST_PERSON = /^(i|i'?ve|i'?m|my|we)\b|\b(i|we) (tried|tested|used|let|turned|disabled|switched|replaced|stopped|bought|built|asked|made|added|found|finally|never|don'?t|use|hand)\b/i;

export const LISTICLE = /^\d+\s+\S*\s*(things|ways|reasons|apps|tips|features|settings|gadgets|devices|plugins|tools|movies|shows|games|products|extensions|mistakes|jobs)\b/i;

export const US_PRICE = /\$\s?\d/;

// Consumer security signals: affects phones, banking, passwords — not just servers.
export const CONSUMER_SEC = /\b(whatsapp|android|iphone|phones?|banks?|banking|upi|otp|passwords?|password managers?|accounts?|gmail|instagram|facebook|apk|apps?|chrome|browsers?|users|customers|wallets?|scams?|fraud|phishing|fake|records|logins?)\b/i;

export const SCAM = /\b(scams?|phishing|fake (app|apk|website|call|event)s?|apk|otp|sextortion|digital arrest|(upi|online|cyber|digital|bank|card|loan|sms|whatsapp|call) fraud)\b/i;

export const HACKED = /\b(hack(s|ed|ers?)?|breach\w*|leak(s|ed)?|malware|ransomware|spyware|stolen|compromis\w*|exposes?)\b/i;

export const INDIA = /₹|\brs\.?\s?\d|\b(india[n]?|hindi|jio|airtel|upi|bsnl|isro)\b/i;

// ── Lane metadata ─────────────────────────────────────────────────────────────

export const TECH_LANES = new Set(['tech', 'tech_fix', 'tech_security']);

export const LANE_LABEL = {
  ai_trick: 'AI trick viewers can use today',
  ai_use: 'AI use case people can try',
  ai_impact: 'AI change that hits the viewer (limits, price, India)',
  ai_safety: 'AI trust/safety news: what it means for you',
  ai_launch: 'AI launch: what changed for the viewer',
  ai_news: 'AI news',
  ai_industry: 'AI industry news (weak fit)',
  tech_security: 'Scam / security alert (tech lane)',
  tech_fix: 'Phone/app fix (tech lane)',
  tech: 'Tech news (tech lane)',
  off: 'Off-channel',
};
