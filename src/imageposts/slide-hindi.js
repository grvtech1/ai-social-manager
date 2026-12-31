// Hindi written in Hindi letters, for the rules on the numbers of a news slide. A nukta may be typed or left out (करोड़, करोड) and पाँच is also typed
// पांच, so the words are written without the nukta and with the dot (ं), and matched either way. Pure.

/** The inside of a character class: the Hindi letters. The full stop । ends a word and is none. */
export const HI_LETTERS = '\\u0900-\\u0963\\u0970-\\u097F';
/** A Hindi text with no nukta and one nasal mark, to compare words. */
export const plain = (text) => String(text).normalize('NFD').replace(/\u093C/g, '').replace(/\u0901/g, '\u0902');
/** The pattern of a word as `plain` writes it: it matches the word with or without its nukta, with either nasal mark. */
export const hindiPattern = (word) => word.replace(/[कखगजडढफय]/g, '$&\\u093C?').replace(/\u0902/g, '[\\u0901\\u0902]');
/** "में", "से", "को": the small words that follow a date or a month. */
export const HI_AFTER_DATE = `(?:में|से|तक|को|का|की|के|पर)(?![${HI_LETTERS}])`;
