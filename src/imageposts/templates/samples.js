// One finished post per template, written like the 17 Oct design preview he approved (AI-PopUp-work/carousel-templates):
// the template picker draws its thumbnails from these, and the tests check every template against them. Facts and
// prices are the ones from his own earlier posts; the sources are named the way the posts named them.

const anthropic = { id: 's1', url: 'https://www.anthropic.com/research', publisher: 'Anthropic', title: 'Investigating unintended model actions', publishedAt: '2026-10-09T00:00:00Z' };
const register = { id: 's2', url: 'https://www.theregister.com/', publisher: 'The Register', title: 'Claude submitted fake murder tip to Philly police during summertime testing', publishedAt: '2026-10-13T00:00:00Z' };
const ars = { id: 's1', url: 'https://arstechnica.com/', publisher: 'Ars Technica', title: 'Gemini 4 Argon arrives for paying subscribers', publishedAt: '2026-10-13T00:00:00Z' };
const geminiHelp = { id: 's2', url: 'https://support.google.com/gemini/', publisher: 'Google Gemini Help', title: 'Gemini Apps plans and limits', publishedAt: '2026-10-09T00:00:00Z' };

/** The look posts had before templates (design v3), for the picker's "Classic" card. */
export const CLASSIC_SAMPLE = Object.freeze({
  kind: 'work', template: 'classic', language: 'hinglish', title: 'Meeting notes',
  slides: [
    { type: 'cover', badge: 'OFFICE HACK', hook: 'Meeting ke *notes* 2 minute mein', sub: 'Ek prompt, poora summary' },
    { type: 'steps', heading: 'Kaise karein', steps: ['Transcript copy karo', 'Prompt paste karo', 'Owner aur date check karo'] },
    { type: 'prompt', label: 'Yeh prompt copy karo', prompt: 'Is meeting transcript ka 5 point summary banao, har point ke saath owner aur deadline likho: [transcript].', note: 'ChatGPT, Gemini, Claude sab mein chalega' },
    { type: 'cta', headline: 'Save karo, kaam aayega', sub: 'Office group mein share karo' },
  ],
  caption: 'Meeting notes ka sabse aasaan tareeka, prompt slide 3 par.',
  hashtags: ['#AI'],
  sources: [],
});

export const TEMPLATE_SAMPLES = Object.freeze({
  breaking: {
    kind: 'news', template: 'breaking', language: 'hinglish', title: 'AI ne police ko jhoothi tip bheji',
    slides: [
      { type: 'cover', badge: 'AI NEWS', hook: 'AI ne police ko *jhoothi* murder tip bheji', sub: 'Aur company ko khud 2 mahine baad pata chala.' },
      { type: 'quote', heading: 'KYA HUA', context: '18 July 2026 · ek AI test', quote: 'Claude ne police ke tip form mein likha: "Maine kisi ko dekha tha."', truthLabel: 'SACH', truth: 'Usne kuch bhi nahi dekha tha. Poori kahani *khud banayi.*', sourceIds: ['s1'], teaser: 'Ye hua kaise?' },
      {
        type: 'timeline', heading: 'KAISE HUA', sourceIds: ['s1', 's2'], teaser: 'Aapke liye sabak',
        events: [
          { when: '18 JULY', text: 'Test mein AI ek police website pe pahuncha' },
          { when: 'USI RAAT', text: 'Tip form bhar ke *submit* kar diya', key: true },
          { when: 'POLICE', text: 'Tip spam mein gayi, kisi ko nuksaan nahi' },
          { when: '28 SEP', text: 'Anthropic ko khud pata chala: *2 mahine baad*' },
        ],
      },
      { type: 'lesson', heading: 'AAPKE LIYE SABAK', statement: 'AI ko kaam do, to likho kya *NAHI* karna hai.', items: ['Form submit mat karna', 'Email ya message mat bhejna', 'Payment mat karna'], tone: 'dont' },
      { type: 'cta', headline: 'Save karo · AI agent wale dost ko bhejo', sub: null },
    ],
    caption: 'AI ne police ko jhoothi murder tip bheji, aur 2 mahine kisi ko pata nahi chala.\n\nPoori kahani slides mein. Aap AI ko kya-kya karne dete ho?\n\nSource: Anthropic, The Register',
    hashtags: ['#AI', '#Claude', '#AINews'],
    sources: [anthropic, register],
  },
  newsroom: {
    kind: 'news', template: 'newsroom', language: 'en', brand: 'gemini', title: 'Google launches Gemini 4 Hydrogen',
    slides: [
      { type: 'cover', badge: 'NEW MODEL', hook: 'Google launches *Gemini 4 Hydrogen*', sub: 'A faster, cheaper Gemini 4 model, announced on Nov 12, 2026' },
      { type: 'stat', value: '$1.50', label: 'per 1M input tokens ($7.50 per 1M output), flat across the 1M-token context', sourceIds: ['s1'], teaser: 'How fast?' },
      { type: 'list', heading: 'Where you can *use* it', items: ['Google AI Studio: and the Gemini API', 'Gemini app: and Google Search', 'Gemini for business: and Antigravity'], sourceIds: ['s1'], teaser: 'Fact check' },
      { type: 'lesson', heading: 'Confirmed vs *not stated*', statement: 'The numbers come from Google itself', items: ['Confirmed: price and launch date', 'Confirmed: where it is available', 'Not stated: independent test results'], tone: 'info', sourceIds: ['s1'] },
      { type: 'cta', headline: 'Save this for your next model pick', sub: null },
    ],
    caption: 'Google launched Gemini 4 Hydrogen on Nov 12, 2026: a fast, efficient model for everyday coding and agent workflows.\n\nSource: Google.',
    hashtags: ['#Gemini', '#GoogleAI', '#AINews'],
    sources: [{ id: 's1', url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-hydrogen/', publisher: 'Google', title: 'Introducing Gemini 4 Hydrogen for Agentic Workflows', publishedAt: '2026-11-12T00:00:00Z' }],
  },
  chat: {
    kind: 'daily', template: 'chat', language: 'hinglish', title: 'Family message ka polite reply',
    slides: [
      { type: 'cover', badge: 'AI TRICK', hook: 'Aise message ka *polite* jawab?', sub: 'AI se 10 second mein. Rishta bhi bachega.', context: { type: 'chat', from: 'Chacha ji', text: 'Beta, shaadi kab kar rahe ho? Sharma ji ka beta to settle bhi ho gaya' } },
      { type: 'chat', messages: [{ from: 'in', text: 'Beta, shaadi kab kar rahe ho? Sharma ji ka beta to settle bhi ho gaya', time: '9:41 PM' }, { from: 'out', text: 'Aapko kya lena-dena, apna dekho', time: '9:42 PM' }], stamp: { text: 'RISHTA KHARAB', tone: 'bad' }, note: 'Gusse mein reply = 1 saal ki naraazgi', teaser: 'Sahi tareeka' },
      { type: 'prompt', label: 'YE PROMPT COPY KARO', prompt: 'Mere [chacha ji] ne pucha: [unka message]. Mujhe respectfully baat taalni hai. Polite aur halka funny Hinglish mein 2 line ka reply do.', note: '[Brackets] mein apni baat daalo. ChatGPT, Claude, Gemini, kisi mein bhi chalega.', teaser: 'AI ka jawab dekho' },
      { type: 'chat', messages: [{ from: 'out', text: 'Chacha ji, aapka aashirwad bana rahe bas! Jis din date fix hogi, sabse pehle mithai aapke ghar aayegi.', time: '9:43 PM' }, { from: 'in', text: 'Haha, khush raho beta!', time: '9:44 PM' }], stamp: { text: 'RISHTA SAFE', tone: 'good' } },
      { type: 'cta', headline: 'Save karo, agle awkward message pe kaam aayega', sub: 'Sabse mushkil message kiska aata hai? Comment karo' },
    ],
    caption: 'Rishtedaar ka awkward sawaal? Gussa nahi, AI se polite jawab.\n\nPrompt slide 3 pe hai. Save karo, kaam aayega.',
    hashtags: ['#AI', '#ChatGPT', '#AITricks'],
    sources: [],
  },
  quiz: {
    kind: 'news', template: 'quiz', language: 'hinglish', title: 'Gemini 4 Argon free hai?',
    slides: [
      { type: 'cover', badge: 'GUESS KARO', hook: 'Gemini 4 Argon *free* mein chalega?', sub: null, options: ['HAAN', 'NAHI'] },
      { type: 'answer', answer: 'B', word: 'NAHI', body: 'Argon abhi sirf *paid users* ke liye hai. Neeche wale plans ko bhi poora access nahi.', sourceIds: ['s1'], teaser: 'To free mein kya?' },
      { type: 'list', heading: 'Free mein kya chalega?', items: ['Gemini Free: Ab sirf Flash-Lite (9 Oct se)', 'Google AI Pro, ₹1,950: Argon dikhega, access plan pe depend', 'Jio offer: Kuch plans pe AI Pro 18 mahine free'], sourceIds: ['s1', 's2'], teaser: 'Aapka score?' },
      { type: 'cta', headline: 'Aapne *sahi* guess kiya?', sub: 'Follow karo: roz 1 AI update' },
    ],
    caption: 'Gemini 4 Argon free mein chalega? Pehle guess karo, phir swipe.\n\nComment mein A ya B likho.\n\nSource: Ars Technica, Google Gemini Help',
    hashtags: ['#AI', '#Gemini', '#AINews'],
    sources: [ars, geminiHelp],
  },
  mistake: {
    kind: 'work', template: 'mistake', language: 'hinglish', title: 'Tricky email ka reply',
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: 'Aise email ka jawab *gusse* mein mat do', sub: '3 galtiyan + sahi reply', context: { type: 'email', from: 'Mehta Traders', role: 'Client', subject: 'Phir se delay??', text: 'Ye teesri baar deadline miss hui hai. Kal tak update nahi mila to contract cancel.', label: 'URGENT' } },
      { type: 'example', tone: 'bad', label: 'GALTI WALA REPLY', text: '*Sorry sorry sir*, isme *humari galti nahi thi, designer chhutti pe tha*. Hum jaldi bhejne ki *try karenge*.', points: ['Zyada sorry = kamzor lagta hai', 'Bahaana = blame wali feel', '"Try karenge" = koi pakki date nahi'], teaser: 'Ab sahi reply' },
      { type: 'example', tone: 'good', label: 'SAHI REPLY · AI KE SAATH', text: 'Mehta ji, delay ke liye maafi chahta hoon. *Final file kal 12 baje tak* aapke paas hogi. *Roz shaam 6 baje update* bhejunga, taaki aage aisa na ho.', points: ['Ek baar maafi, bahaana nahi', 'Pakki date aur time', 'Aage ka plan'], teaser: 'Prompt copy karo' },
      { type: 'prompt', label: 'YE PROMPT COPY KARO', prompt: 'Is draft ko polite, professional email mein badlo: [apni raw baat]. Tone pakka par diplomatic. Context: [aaya hua email]. 4 sentence se zyada nahi.', note: 'Bhejne se pehle date aur commitment khud check karo.' },
      { type: 'cta', headline: 'Save karo, agla tricky email aayega hi', sub: 'Office group mein share karo' },
    ],
    caption: 'Client ka gusse wala email? Sorry-sorry aur bahaane nahi.\n\n3 galtiyan, sahi reply aur ready prompt slides mein. Save karo.',
    hashtags: ['#AI', '#OfficeHacks', '#Email'],
    sources: [],
  },
  top3: {
    kind: 'daily', template: 'top3', language: 'hinglish', title: 'Kaunsa AI kis kaam ka',
    slides: [
      { type: 'cover', badge: 'TOP 3', hook: 'Kaunsa AI *kis kaam* ka?', sub: '3 kaam, 3 AI. #1 sabse zyada logon ke kaam ka.' },
      { type: 'rank', rank: 3, kicker: 'CODING, BUGS DHOONDHNA', name: 'Gemini', tag: 'Free bhi, Pro bhi', why: 'Code likhne aur *bugs pakadne* ke liye badhiya', teaser: '#2' },
      { type: 'rank', rank: 2, kicker: 'RESEARCH, WEBSITES', name: 'ChatGPT', tag: 'Free bhi, Plus bhi', why: 'Websites khol ke *research* aur lambi baat-cheet', teaser: '#1' },
      { type: 'rank', rank: 1, kicker: 'DOCS, PPT, EXCEL', name: 'Claude', tag: 'Free bhi, Pro bhi', why: 'Lambe documents aur *office ka kaam* sabse saaf', teaser: 'Free wala option' },
      { type: 'list', heading: 'Paise dene se pehle *free* mein try karo', items: ['ChatGPT Free: roz ke sawaal', 'Claude Free: documents aur likhna', 'Gemini Free: Google apps ke saath'] },
      { type: 'cta', headline: 'Aapka pick? Comment mein 1, 2 ya 3', sub: null },
    ],
    caption: 'Har AI har kaam ke liye nahi. Kaunsa kis kaam ka, countdown mein.\n\nAapka pick? Comment mein 1, 2 ya 3.',
    hashtags: ['#AI', '#ChatGPT', '#Claude'],
    sources: [],
  },
});
