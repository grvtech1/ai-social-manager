// What each drawing of the engine shows, in words for the AI. One with `only` is about one subject: a script that never speaks of it is not
// offered it (the first real try put a resume on a line about languages).
const DRAWINGS = Object.freeze({
  exam: { say: 'an answer sheet being marked: a test, a check, right answers' },
  book: { say: 'an open book with a marked line: a report, a study, a guide, a rule' },
  search: { say: 'a globe with a magnifier: searching, finding, the internet' },
  web: { say: 'a web page with a marked line: a website, news, an article' },
  chat: { say: 'a phone chat with an AI: asking it, its answer, a prompt' },
  equal: { say: 'two bars of the same height: no difference, a tie, comparing' },
  timer: { say: 'a stopwatch: time, waiting, slow or fast' },
  context: { say: 'a robot that gets a sheet of details: telling the AI more about you' },
  costume: { say: 'a robot in a doctor coat: pretending to be an expert', only: /\b(expert|doctor|role|act as|bano|banke|ban jao)\b/i }, // hinglish-ok: reads the Hinglish script, never shown
  tip: { say: 'money in front of a robot: pay, a bribe, a price', only: /\b(paisa|paise|lalach|rupaye|rupees|dollars?|inaam|reward|price|kharcha)\b|[₹$]/i }, // hinglish-ok: reads the Hinglish script, never shown
  punch: { say: 'a boxing glove at a robot: a threat, anger', only: /\b(dhamki|mukka|gussa|threat|maar\w*)\b/i }, // hinglish-ok: reads the Hinglish script, never shown
  oldai: { say: 'an old computer falling asleep: old technology', only: /\b(purana|purane|purani|old|outdated)\b/i }, // hinglish-ok: reads the Hinglish script, never shown
  resume: { say: 'a resume beside a job post: applying for a job', only: /\b(resume|cv|job|naukri|interview)\b/i }, // hinglish-ok: reads the Hinglish script, never shown
  made: { say: 'a robot handing over a finished resume', only: /\b(resume|cv)\b/i }, // hinglish-ok: reads the Hinglish script, never shown
  forward: { say: 'a photo forwarded in a family chat gets a question mark: a forwarded message, a rumour' },
  realfake: { say: 'two photos that look the same, one made by AI: real or fake' },
  mark: { say: 'a magnifier finds a hidden mark inside a photo: a watermark, a hidden sign' },
  note: { say: 'a banknote held to a lamp shows its watermark: checking that money is real' },
  detector: { say: 'a checking website scans a photo and finds that AI made it: a detector, a test tool' },
  nomark: { say: 'the same checking website ends with a question mark: nothing found, still not sure' },
  lens: { say: 'a photo under a lens and other web pages with the same photo: where a picture came from' },
  private: { say: 'a photo with a shut lock, stopped on its way to a server: privacy, do not upload' },
});

/** What a drawing shows; its own name for one this app does not know yet. */
export const meaningOf = (kind) => DRAWINGS[kind]?.say ?? kind;

/** The engine's drawings that suit this script (all of them when none would be left). */
export function drawingsFor(kinds, script) {
  const fit = kinds.filter((k) => !DRAWINGS[k]?.only || DRAWINGS[k].only.test(script));
  return fit.length > 0 ? fit : kinds;
}
