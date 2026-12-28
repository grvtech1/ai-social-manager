// Which words in Latin letters are plain Hindi to the First edit (first-edit-words.js): his transcripts are Hinglish in Latin letters, and a
// Hindi word may be told in another form, an English word or a name may not. The list is short on purpose: a word that is missing only keeps a
// sentence in, a wrong one could lose it. So it holds no number, time, order or amount, no "only", "if" or "maybe", and neither side of a pair
// of opposites (bought and sold, big and small, before and after): those must be said again as they are. Made up by hand from general use. Pure.
import { folded, isEnglish, verbForms } from './common-words.js';
import { romaniseToken } from '../media/romanise.js';
import { ear } from './ear.js';

const words = (list) => list.flatMap((row) => row.split(' '));

// More ways the small words are written, by him and by the recogniser; words that only join ("kyunki") or stand for a thing named elsewhere ("cheez");
// and English words that are spelled like one ("to", "the", "use", "main").
const SMALL_TOO = words([
  'to toh h hai hain hein ho hoon hu hun hi bhi bi me mein mai main ne ko ka ke ki kee se pe par per or aur ya yaa', // hinglish-ok: words he says
  'ye yeh yah wo woh vo voh vah is us un in ise use unhe unhein isko usko inko unko isme ismein usme usmein iske uske uska uski iska iski unke inke unka unki isne usne unhone unhonne inhone', // hinglish-ok: words he says
  'jo jab tab tabhi ab koi kuch kuchh kisi kisko jisko jinko kya ek ye yahi wahi hum ham humein hamein hume hame maine mene', // hinglish-ok: words he says
  'tha thi the thaa gaya gya gayi gaye raha rahe rahi rha kar karta karte karti karna karne kare karo karke kiya kiye kari kara hua hui hue hota hote hoti jata jaata jaate jaati', // hinglish-ok: words he says
  'apna apne apni liye lie likha pata chalo bola aaj aise aisa esa ese baare bare tak yahan yaha wahan waha chahiye chahie chaiye do de di dete dena haan han haa kyunki kyuki lekin phir fir cheez chiz cheezein cheezen cheezon baat but so are us', // hinglish-ok: words he says
]);

// Verbs, in all their forms (common-words.js verbForms).
const STEMS = words([
  'kah keh bol sun dekh dikh dikha padh likh seekh sikh samajh samjh samjha samajha soch bata batla puch pooch poochh maan jaan pehchan pehchaan dhoondh dhundh', // hinglish-ok: words he says
  'ban bana lag chal chala rakh mil mila bhej pahunch pahuch pahuncha pakad daal dal phenk utha chun sambhal sambhaal nibha azma aazma', // hinglish-ok: words he says
  'badal badl sudhar sudhaar bigad bigaad ghum ghuma ghoom khel nikhar banwa karwa likhwa bulwa dilwa chhap chhaap ruka thak', // hinglish-ok: words he says
]);

const PLAIN = words([
  'mujhe mujhko mujhse mera mere meri hamara hamare hamari humara humare humari humko hamko humse humne hamne tum tumhe tumhein tumko tumse tumne tumhara tumhare tumhari aap aapko aapse aapne aapka aapke aapki', // hinglish-ok: words he says
  'isse usse inse unse iski uski ispe uspe inmein unmein jisse jisne jiska jiske jiski jismein jinka jinke jinki jinhone kisne kisse kiska kiske kiski khud', // hinglish-ok: words he says
  'jaise jaisa jaisi waise waisa waisi itna itne itni utna utne utni kitna magar balki jabki taaki isliye yaani yani matlab bas bilkul ekdam sach sachmuch bahut bohot bahot kaafi kafi', // hinglish-ok: words he says
  'hona hone honi hoga hoge hogi honge hoke hokar hojao jaana jana jaane jaye jaaye jao jaao jaayega jayega jaayegi jayegi jaayenge jaake jaakar karega karegi karenge karunga karoge karein karen karenge kijiye karwana karaya', // hinglish-ok: words he says
  'rehna rahna rehne rehta rahta rehte rehti rahega rahegi rahenge sakta sakte sakti sake saka sakega sakein chahta chahte chahti chahe rakhna rakhta rakhte', // hinglish-ok: words he says
  'baatein baaton kaam kaamon naam jagah tareeka tarika tareeke tarike tareeki wajah vajah tarah taraf saath sath zariye madad koshish sawaal sawal jawaab jawab galti galtiyan', // hinglish-ok: words he says
  'zaroorat jarurat zarurat farak fark asar nateeja natija hissa mauka mauke maamla mamla jaankari jankari dhyaan dhyan khayal awaaz awaz kahani kahaniyan duniya yaad malum maloom dimaag dimag haath aankh aankhein chehra nazar', // hinglish-ok: words he says
  'logon doston dosto dost yaar bhai aadmi insaan ghar gharon dukaan dukan paisa paise paison gaadi gadi gaadiyan kitaab kitab kitaabein paani pani bijli khana sapna sapne mausam darwaza darwaze kisaan kisan rasta raasta raaste raste chashma sabzi sabji grahak graahak', // hinglish-ok: words he says
  'accha achha acha theek thik asli zaroori jaroori zaruri poora pura poore poori khaas khas shandaar kamaal ajeeb khush pareshaan pareshan', // hinglish-ok: words he says
]);

const PLAIN_HINDI = new Set([...PLAIN, ...STEMS.flatMap(verbForms)].map(folded));

/** Hindi words as they are listed in Devanagari, with the ways each is written in Latin letters. */
export const bothScripts = (hindi) => [...hindi, ...hindi.map(romaniseToken), ...hindi.map((w) => romaniseToken(w).replace(/aa/g, 'a'))];
/** Words that only join: a sentence says the same with another one or without it. Not here: who, when, where, tense, "also", "only", "or", "one". */
export const JOINERS = new Set([...bothScripts('ने को में और का के की कि से पर पे तो लेकिन फिर क्योंकि लिए बारे हाँ हां'.split(' ')), ...'me toh kee fir kyuki lie bare han haa but so are'.split(' ')]); // hinglish-ok: words he says

const sounds = new Map();
function soundOf(word) {
  const latin = (/^[a-z]/.test(word) ? word : romaniseToken(word).toLowerCase()).replace(/^h$/, 'hai').replace(/^th(i|e|aa)$/, 'tha');
  const w = latin.length > 3 ? latin.replace(/(?<=[aeiou])[nh]$/, '') : latin.replace(/(?<=[aeiou])h$/, '');
  const { key, vowels } = ear(w);
  return [key, vowels[0], w.endsWith('o'), /ay[aei]$/.test(w), ...(w.replace(/c+h+/g, 'c').match(/[kgjtdbp]h/g) ?? [])].join();
}
/**
 * A Hindi word in either script as it must sound to be the same word: "khola" and "kholi" are one, but "khula" (its first vowel), "kholo" (an order),
 * "kholega", "mila" beside "milaya" and "padha" beside "pada" are others.
 */
export function hindiSound(word) {
  if (!sounds.has(word)) sounds.set(word, soundOf(word));
  return sounds.get(word);
}

/** The First edit's small words in Latin letters. */
export const SMALL_ROMAN = Object.freeze(SMALL_TOO);
/** Whether a word in Latin letters (cleanWord) is plain Hindi. A word that is English too is English. */
export const isPlainHindi = (word) => PLAIN_HINDI.has(folded(word)) && !isEnglish(word);
