// What each drawing of the engine shows, in words for the AI. One with `only` is about one subject: a script that never speaks of it is not
// offered it (the first real try put a resume on a line about languages).
const PHOTO = /\b(photos?|images?|tasveer\w*|pictures?)\b/i; // hinglish-ok: reads the Hinglish script, never shown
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
  forward: { say: 'a photo forwarded in a family group chat, then a question mark: is it real?', only: PHOTO },
  realfake: { say: 'two photos that look the same, then one is shown to be AI-made', only: PHOTO },
  mark: { say: 'a magnifier finds a hidden mark inside a photo', only: PHOTO },
  detector: { say: 'a photo is checked on a web page: found, it is AI-made', only: PHOTO },
  nomark: { say: 'a photo is checked on a web page: nothing found, so not sure', only: PHOTO },
  lens: { say: 'web pages that have the same photo: where it first came from', only: PHOTO },
  private: { say: 'a locked photo that must not go to a server: privacy', only: PHOTO },
  note: { say: 'a banknote against a lamp, its watermark glows', only: /\b(watermark|note|notes)\b/i },
  made: { say: 'a robot handing over a finished resume', only: /\b(resume|cv)\b/i }, // hinglish-ok: reads the Hinglish script, never shown
});

/** What a drawing shows; its own name for one this app does not know yet. */
export const meaningOf = (kind) => DRAWINGS[kind]?.say ?? kind;

/** The engine's drawings that suit this script (all of them when none would be left). */
export function drawingsFor(kinds, script) {
  const fit = kinds.filter((k) => !DRAWINGS[k]?.only || DRAWINGS[k].only.test(script));
  return fit.length > 0 ? fit : kinds;
}
