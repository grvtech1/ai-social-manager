// The printed pages of a script-made reel (the engine's page beats). A page looks like a source, so apart from the two spoken lines on it every
// word comes from this file: it claims nothing, names nobody and holds no number. Pure functions.

// view -> what it is (for the AI), the most letters of its [title, marked line] (measured with the engine's own fit: nearly every phrase that
// long fits; the engine still has the last word on each), and whether it looks like somebody's paper
const VIEWS = Object.freeze({
  letter: { say: 'a rule or a notice', max: [14, 12], paper: true },
  clipped: { say: 'a form or an agreement', max: [16, 18], paper: true },
  glass: { say: 'news that is read closely', max: [20, 16], paper: true },
  cutting: { say: 'a short news item', max: [24, 16], paper: true },
  laptop: { say: 'an app, a website or code', max: [24, 18] },
  phone: { say: 'a message or a phone app', max: [24, 16] },
  slips: { say: 'two answers compared: the title is the weaker one and gets crossed out, the marked line is the better one', max: [22, 24] },
  galley: { say: 'a text being corrected: the title is the old wording and gets crossed out, the marked line is the new one', max: [18, 24] },
});
const UNKNOWN = Object.freeze({ max: [14, 12], paper: true }); // a view of a newer engine: offered by its name, and held to the strictest rule
const viewOf = (view) => (Object.hasOwn(VIEWS, view) ? VIEWS[view] : { ...UNKNOWN, say: view });
export const pageSay = (view) => viewOf(view).say;
export const pageMax = (view) => viewOf(view).max;

// a brand or an office spelled as one (ChatGPT, OpenAI, RBI): printed on a letter or a newspaper it would look like their own
const SPELLED_NAME = /\p{Ll}\p{Lu}|(?<![\p{L}])(?!AI(?![\p{L}]))\p{Lu}{2,6}(?![\p{L}])/u;
// names that are spelled like any other word: firms and offices his videos speak about
const KNOWN_NAMES = new Set(('aadhaar aadhar adobe airtel amazon android anthropic apple canva claude copilot deepseek facebook flipkart gemini gmail google grok ' +
  'infosys instagram iphone irctc jio linkedin meta microsoft netflix nvidia paytm perplexity phonepe reliance samsung sebi spotify swiggy tata telegram ' +
  'tesla twitter uber whatsapp windows youtube zomato').split(' '));
const CAPITAL = /^[^\p{L}]*\p{Lu}/u;
const wordsOf = (text) => text.split(/\s+/).filter(Boolean);
/**
 * True when a page that looks like a paper would carry a name: one spelled like a brand or an office, one of the known ones, or a word with a capital in the
 * middle of a sentence. `said` = the whole line the words come from: it tells whether they open a sentence (there every word has a capital).
 */
export function namesSomeone(view, text, said = text) {
  if (!viewOf(view).paper) return false;
  const words = wordsOf(text);
  if (SPELLED_NAME.test(text) || words.some((w) => KNOWN_NAMES.has(w.toLowerCase().replace(/[^\p{L}]+/gu, '')))) return true;
  const at = said.indexOf(text);
  const opens = at <= 0 || /[.!?:|\u0964]\s*$/.test(said.slice(0, at));
  return words.slice(opens ? 1 : 0).some((w) => CAPITAL.test(w) && !/^[^\p{L}]*AI[^\p{L}]*$/u.test(w));
}

// The small print. A sentence that holds words of the page itself is left out: the engine refuses small print that repeats them.
const SMALL_PRINT = Object.freeze([
  'Ye page sirf is video ke liye banaya gaya hai.', // hinglish-ok: drawn in the Hinglish reel, not in the app
  'Yeh kisi asli kagaz ki photo nahi hai.', // hinglish-ok: drawn in the Hinglish reel, not in the app
  'Rang se dikhaye gaye shabd wahi hain jo aap sun rahe ho.', // hinglish-ok: drawn in the Hinglish reel, not in the app
  'Baaki chhoti likhai sirf jagah bharne ke liye hai.', // hinglish-ok: drawn in the Hinglish reel, not in the app
  'This page is drawn for the video you are watching.',
  'It is not a copy of any real paper.',
  'The marked words are the ones you hear.',
  'These small lines carry no facts at all.',
]);
const plain = (text) => ` ${String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const strings = (value) => (typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(strings));
function smallPrint(args) {
  const taken = strings(args).filter((t) => t.trim().includes(' ') || t.trim().length >= 5).map(plain);
  return SMALL_PRINT.reduce((body, sentence) => {
    const next = body ? `${body} ${sentence}` : sentence;
    return taken.some((t) => plain(next).includes(t)) ? body : next;
  }, '');
}
const printedOn = (args) => ({ ...args, body: smallPrint(args) });

const SERIES_LETTERS = 18; // what the newspaper's name holds (the channel's name)
const paperName = (series) => (series && !/\d/.test(series) && series.length <= SERIES_LETTERS ? series : 'Video Notes');
const longest = (line) => line.split(/\s+/).reduce((best, w) => (w.length > best.length ? w : best));

// beat -> the arguments it takes besides view and enter; first and second = the moments of the title and of the marked line
const BEATS = Object.freeze({
  pageDoc: ({ title, marked, second }) => printedOn({ at: second, title, rows: [{ label: 'You hear', text: marked, mark: 'marker' }, { label: 'This page', text: 'Sirf drawing' }] }), // hinglish-ok: drawn in the Hinglish reel, not in the app
  pageListing: ({ title, marked, second, series }) => printedOn({ at: second, paper: paperName(series), edition: ['Drawn page', 'Video only'], title, facts: ['Sirf drawing'], focus: { lead: 'Suno', text: marked } }), // hinglish-ok: drawn in the Hinglish reel, not in the app
  pageScreen: ({ title, marked, second }) => ({ at: second, title, files: ['drawing'], text: title, strong: marked }),
  pageProof: ({ title, marked, first, second }) => printedOn({ at: first, then: second, labels: ['Pehle', 'Ab'], before: title, after: marked, mark: longest(marked), note: 'Drawing' }), // hinglish-ok: drawn in the Hinglish reel, not in the app
});

const MARK_S = 0.3; // s a marker or a strike takes (the engine's HIT)
// how long after its word each moment is still moving (title, marked line), as the engine's beat-meta.js times them:
// a screen types the whole prompt before its marker; a correction drops its note after the strike
const DURS = Object.freeze({
  pageScreen: (title, marked) => [MARK_S, Math.min(1.3, 0.03 * (title.length + marked.length)) + MARK_S],
  pageProof: () => [0.55, MARK_S],
});
export const pageDurs = (beat, title, marked) => DURS[beat]?.(title, marked) ?? [MARK_S, MARK_S];

/** The one beat of a page shot. page = { view, beat } as the engine pack lists it. */
export function pageBeat(page, parts) {
  return { beat: page.beat, x: 540, y: 830, args: { enter: { start: 0 }, view: page.view, ...BEATS[page.beat](parts) } };
}

const SAMPLE = Object.freeze({ title: 'a b', marked: 'c d', first: { start: 0 }, second: { start: 0 }, series: '' });
/** The pages of an engine pack that this app can fill: a beat it knows, which takes everything it would be given. */
export const offered = (pages) => pages.filter((p) => BEATS[p.beat] && Object.keys(pageBeat(p, SAMPLE).args).every((k) => p.args.includes(k)));

const PER_PAGE = 4; // at most one page in this many shots
/**
 * The limits of a reel's pages, in shot order: at most one in four shots, never two in a row, no view twice, never the first or the last shot.
 * A page over a limit becomes the words card with its marked line (`drawing` under it).
 */
export function withinLimits(shots, fills, drawing) {
  const most = Math.floor(shots.length / PER_PAGE);
  const views = new Set();
  let last = -2;
  return new Map(shots.flatMap((shot, i) => {
    const fill = fills.get(shot.id);
    if (fill?.template !== 'page') return fill ? [[shot.id, fill]] : [];
    const [{ kind }, line] = fill.things;
    if (i > 0 && i < shots.length - 1 && i - last > 1 && views.size < most && !views.has(kind)) {
      views.add(kind);
      last = i;
      return [[shot.id, fill]];
    }
    return [[shot.id, { template: 'words', things: [line, { kind: drawing, text: '', at: line.at }] }]];
  }));
}
