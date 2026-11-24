// R5 P3 hardening: word pairs that are one or two letters apart and still two different words, so a "spelling fix" between
// them changes what he says: near-homophones (accept/except), one-letter flips (trust/truth, worse/worst), antonyms and
// look-alikes (hiring/firing), and the Roman-Hinglish ones (kabhi sometimes, sabhi all, kam less, kaam work).
// A pair is refused in BOTH directions (text-spelling.js). Only different words are listed: real spellings of one word
// (nahi/nahin, yaha/yahan, recieve/receive, hazar/hazaar) are not here. Lower case, apostrophes dropped, as the rule reads words.
// No imports; pure data.

// "a/b": two words that must never replace each other.
const PAIRS = `hiring/firing hired/fired trust/truth accept/except access/excess affect/effect lose/loose then/than from/form worse/worst higher/lighter
  advice/advise adopt/adapt adverse/averse allusion/illusion altar/alter angel/angle anger/angel audio/audit better/bitter better/butter
  board/bored bought/brought brake/break caption/captain casual/causal cloth/clothe comment/command compliment/complement cost/coast
  council/counsel dairy/diary desert/dessert device/devise discreet/discrete edition/addition eminent/imminent emigrate/immigrate elicit/illicit
  ensure/insure envelop/envelope flair/flare follow/fellow formally/formerly forth/fourth form/forum fund/found gain/again cash/catch human/humane
  later/latter learn/lean lessen/lesson loath/loathe martial/marital model/modal models/modals moral/morale naval/navel patience/patients
  peace/piece personal/personnel plain/plane price/prize prices/prizes principal/principle profit/prophet public/pubic quiet/quite quit/quite
  raise/rise praise/raise sight/site sold/solid speed/spend stake/steak stationary/stationery suit/suite their/there though/through
  thought/though though/tough viral/vital wander/wonder weather/whether where/were whole/hole whose/whos your/youre scene/scent know/now knew/new`;

// The Roman-Hinglish pairs and groups. Matching data for the spelling check (words people say), not text anyone reads in the app.
const HINGLISH_PAIRS = 'kabhi/kahin kahan/kahin yahin/wahin sahi/sabhi sabse/sabhi ho/hai kam/kaam kal/kaal baad/bad paas/pass dena/lena'; // hinglish-ok: spelling-check matching data, not UI text
// "a b c": every two words of a group are confusable (where, when, here/there: one letter apart, different meaning).
const HINGLISH_GROUPS = ['kahan jahan yahan wahan', 'kabhi jabhi tabhi sabhi abhi']; // hinglish-ok: spelling-check matching data, not UI text

const split = (text) => text.split(/\s+/).filter(Boolean);
const both = (a, b) => [`${a}>${b}`, `${b}>${a}`];
const pairsOf = (words) => split(words).flatMap((pair) => both(...pair.split('/')));
const groupPairs = (group) => split(group).flatMap((a, i, words) => words.slice(i + 1).flatMap((b) => both(a, b)));

/** Every confusable pair as "a>b", in both directions. */
export const CONFUSABLE = new Set([...pairsOf(PAIRS), ...pairsOf(HINGLISH_PAIRS), ...HINGLISH_GROUPS.flatMap(groupPairs)]);
