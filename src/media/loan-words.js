// English words and product names as a Hindi-mode recogniser writes them ("वीडियो"): letter by letter they come out
// wrong ("veediyo"). The right spelling, then every way it is heard. A wrong entry is worse than a missing one, because
// a Hindi word would change: nothing here may also be a Hindi word (कल, बस, सेव, मोड, सोरा stay out). क्लाउड stays out
// too: it is as often Claude as cloud, and the English listening can tell which.
const HEARD = Object.freeze({
  // names
  ChatGPT: 'चैटजीपीटी', GPT: 'जीपीटी', Gemini: 'जेमिनी जेमिनाई', Google: 'गूगल गुगल', OpenAI: 'ओपनएआई', AI: 'एआई', Claude: 'क्लॉड',
  Copilot: 'कोपायलट', Canva: 'कैनवा', Perplexity: 'परप्लेक्सिटी', DeepSeek: 'डीपसीक', Meta: 'मेटा', Microsoft: 'माइक्रोसॉफ्ट',
  YouTube: 'यूट्यूब यूटूब', Instagram: 'इंस्टाग्राम इन्स्टाग्राम', Insta: 'इंस्टा', Facebook: 'फेसबुक', WhatsApp: 'व्हाट्सएप व्हाट्सऐप वॉट्सऐप वॉट्सएप',
  Telegram: 'टेलीग्राम', LinkedIn: 'लिंक्डइन', GitHub: 'गिटहब', Android: 'एंड्रॉयड एंड्रॉइड', iPhone: 'आईफोन', Windows: 'विंडोज विंडोस',
  Chrome: 'क्रोम', Amazon: 'अमेजन अमेज़ॉन', Excel: 'एक्सेल',
  // apps, phones, computers
  app: 'ऐप एप', apps: 'ऐप्स एप्स', application: 'एप्लीकेशन ऐप्लीकेशन एप्लिकेशन ऐप्लिकेशन', account: 'अकाउंट एकाउंट', update: 'अपडेट',
  upload: 'अपलोड', download: 'डाउनलोड डाऊनलोड', install: 'इंस्टॉल इन्स्टॉल इंस्टाल', setting: 'सेटिंग', settings: 'सेटिंग्स', screen: 'स्क्रीन',
  screenshot: 'स्क्रीनशॉट', phone: 'फोन', mobile: 'मोबाइल', laptop: 'लैपटॉप', computer: 'कंप्यूटर कम्प्यूटर कंप्युटर', keyboard: 'कीबोर्ड',
  camera: 'कैमरा', battery: 'बैटरी', charging: 'चार्जिंग', file: 'फाइल', files: 'फाइल्स', folder: 'फोल्डर', storage: 'स्टोरेज', memory: 'मेमोरी',
  software: 'सॉफ्टवेयर', browser: 'ब्राउजर', website: 'वेबसाइट', internet: 'इंटरनेट इन्टरनेट', online: 'ऑनलाइन',
  offline: 'ऑफलाइन', server: 'सर्वर', backup: 'बैकअप', data: 'डेटा डाटा', password: 'पासवर्ड', login: 'लॉगिन लॉगइन',
  security: 'सिक्योरिटी', privacy: 'प्राइवेसी', notification: 'नोटिफिकेशन',
  // what is pressed and done
  click: 'क्लिक', button: 'बटन', menu: 'मेन्यू मेनू', option: 'ऑप्शन आप्शन', options: 'ऑप्शन्स ऑप्शंस', select: 'सेलेक्ट सिलेक्ट',
  delete: 'डिलीट डिलिट', edit: 'एडिट', editing: 'एडिटिंग', editor: 'एडिटर', copy: 'कॉपी', paste: 'पेस्ट', type: 'टाइप', open: 'ओपन',
  search: 'सर्च', scroll: 'स्क्रॉल', scan: 'स्कैन', create: 'क्रिएट', generate: 'जनरेट जेनरेट', translate: 'ट्रांसलेट', check: 'चेक',
  submit: 'सबमिट', error: 'एरर', fix: 'फिक्स', support: 'सपोर्ट', help: 'हेल्प',
  // making and posting videos
  video: 'वीडियो विडियो वीडिओ', videos: 'वीडियोज वीडियोस', audio: 'ऑडियो', image: 'इमेज', photo: 'फोटो', reel: 'रील', reels: 'रील्स',
  channel: 'चैनल', subscribe: 'सब्सक्राइब सब्स्क्राइब', subscribers: 'सब्सक्राइबर्स', followers: 'फॉलोअर्स', follow: 'फॉलो', like: 'लाइक',
  comment: 'कमेंट कमेन्ट', share: 'शेयर', post: 'पोस्ट', story: 'स्टोरी', message: 'मैसेज', chat: 'चैट', email: 'ईमेल', link: 'लिंक',
  content: 'कंटेंट', creator: 'क्रिएटर', creators: 'क्रिएटर्स', viral: 'वायरल', trending: 'ट्रेंडिंग', live: 'लाइव', script: 'स्क्रिप्ट',
  thumbnail: 'थंबनेल', caption: 'कैप्शन', background: 'बैकग्राउंड', filter: 'फिल्टर', effect: 'इफेक्ट', animation: 'एनिमेशन', voice: 'वॉइस वॉयस',
  music: 'म्यूजिक', text: 'टेक्स्ट', design: 'डिजाइन', template: 'टेम्पलेट टेंपलेट', slide: 'स्लाइड', presentation: 'प्रेजेंटेशन',
  document: 'डॉक्यूमेंट', PDF: 'पीडीएफ', quality: 'क्वालिटी', profile: 'प्रोफाइल',
  // AI talk
  model: 'मॉडल', models: 'मॉडल्स', prompt: 'प्रॉम्प्ट प्रॉम्ट प्रोम्प्ट', tool: 'टूल', tools: 'टूल्स', feature: 'फीचर', features: 'फीचर्स',
  version: 'वर्जन वर्शन', code: 'कोड', coding: 'कोडिंग', developer: 'डेवलपर', agent: 'एजेंट', assistant: 'असिस्टेंट', robot: 'रोबोट',
  automation: 'ऑटोमेशन', technology: 'टेक्नोलॉजी', digital: 'डिजिटल', artificial: 'आर्टिफिशियल', intelligence: 'इंटेलिजेंस',
  research: 'रिसर्च', report: 'रिपोर्ट', project: 'प्रोजेक्ट', launch: 'लॉन्च लांच', latest: 'लेटेस्ट', new: 'न्यू', free: 'फ्री',
  // money and work
  plan: 'प्लान', premium: 'प्रीमियम', subscription: 'सब्सक्रिप्शन', price: 'प्राइस', offer: 'ऑफर', limit: 'लिमिट',
  payment: 'पेमेंट', company: 'कंपनी कम्पनी', business: 'बिजनेस',
  team: 'टीम',
  // news
  police: 'पुलिस', murder: 'मर्डर मडर', case: 'केस',
  // everyday words
  use: 'यूज', user: 'यूजर', users: 'यूजर्स', trick: 'ट्रिक', tricks: 'ट्रिक्स', tip: 'टिप', tips: 'टिप्स', step: 'स्टेप', steps: 'स्टेप्स',
  simple: 'सिंपल', easy: 'ईजी', best: 'बेस्ट', smart: 'स्मार्ट', fast: 'फास्ट', speed: 'स्पीड', problem: 'प्रॉब्लम प्रोब्लम', example: 'एग्जाम्पल',
  important: 'इम्पोर्टेंट इंपोर्टेंट', actually: 'एक्चुअली', basically: 'बेसिकली', directly: 'डायरेक्टली', number: 'नंबर नम्बर',
  percent: 'परसेंट', November: 'नवंबर नवम्बर', December: 'दिसंबर दिसम्बर', October: 'अक्टूबर',
});

// One form for a heard word: the dot of a borrowed sound (ज़, फ़) is left out, both nasal signs are one. ड़ and ढ़ keep
// their dot: they are Hindi letters of their own (मोड़ is a turn, मोड is "mode").
const form = (word) => word.normalize('NFD').replace(/(?<![डढ])़/g, '').replace(/ँ/g, 'ं').normalize('NFC');

const LOANS = new Map(Object.entries(HEARD).flatMap(([english, heard]) => heard.split(' ').map((w) => [form(w), english])));

/** The English spelling of one Devanagari word heard for an English word or a name, or null. */
export const loanWord = (word) => LOANS.get(form(String(word).replace(/[।॥]/g, ''))) ?? null;

export const LOAN_COUNT = Object.keys(HEARD).length;
