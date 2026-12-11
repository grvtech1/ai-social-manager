// An AI answer whose recommended hook (0) warns in the hook checks; hook 1 passes (copied from test/hook-writer.test.js). Not a test file.
export const aiAnswer = (over = {}) => ({
  question: 'Kya aap ChatGPT sahi use karte ho?', // hinglish-ok: test fixture
  problem: 'Log ek line ka sawaal poochte hain.', // hinglish-ok: test fixture
  takeaway: 'Sawaal mein context do.', // hinglish-ok: test fixture
  hooks: [
    { text: 'ChatGPT ko aise sawaal mat poochna.', angle: 'mistake', rationale: 'Warning opener.', template: 'you-are-wrong' }, // hinglish-ok: test fixture
    { text: 'Aap ChatGPT galat use kar rahe ho.', angle: 'mistake', rationale: 'Correction opener.', template: 'you-are-wrong' }, // hinglish-ok: test fixture
    { text: 'Ye prompt jawab do guna behtar karta hai.', angle: 'outcome', rationale: 'Result opener.', template: 'result-first' }, // hinglish-ok: test fixture
  ],
  recommendedHook: 0,
  hookRationale: 'Warning grabs attention.',
  scenes: [
    { id: 's1', role: 'hook', narration: 'ChatGPT ko aise sawaal mat poochna. Teen galtiyan, teesri sabse common hai.', visual: { type: 'title', headline: 'Aap bhi yahi galti?' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's2', role: 'context', narration: 'Pehli galti, aap ek line ka sawaal poochte ho. Lekin ek problem aur hai.', visual: { type: 'title', headline: 'Ek line ka sawaal' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's3', role: 'explanation', narration: 'Sawaal mein apna kaam, apni zaroorat aur ek example likho.', visual: { type: 'title', headline: 'Context do' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's4', role: 'takeaway', narration: 'Context doge to jawab seedha kaam ka aayega.', visual: { type: 'title', headline: 'Context = accha jawab' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's5', role: 'cta', narration: 'Comment karo PROMPT, main template bhej dunga.', visual: { type: 'cta', headline: 'Comment karo PROMPT' }, claimIds: [] }, // hinglish-ok: test fixture
  ],
  claims: [{ id: 'c1', text: 'Sawaal mein context do.', type: 'advice', sourceIds: [] }], // hinglish-ok: test fixture
  demo: { required: false, instructions: [] },
  cta: { text: 'Comment karo PROMPT', action: 'comment' }, // hinglish-ok: test fixture
  cover: { text: 'Aap bhi yahi galti?' }, // hinglish-ok: test fixture
  youtube: { title: 'ChatGPT prompt galti: 3 cheezein', description: 'ChatGPT se better jawab kaise lein.', tags: ['chatgpt prompt'] }, // hinglish-ok: test fixture
  instagram: { caption: 'ChatGPT se better jawab ka tareeka.', hashtags: ['#ChatGPT'] }, // hinglish-ok: test fixture
  disclosureNotes: [],
  ...over,
});
