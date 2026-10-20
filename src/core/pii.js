// A private person's details in text the video shows: an email address, an Indian phone number, an
// Aadhaar-like number. QC scans everything on screen with these (src/qc/checks.js), and the
// storyboard never puts a source line that holds one on screen (src/scripting/storyboard.js).
export const PRIVATE_DETAILS = Object.freeze([
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, 'email address'],
  [/(\+91[\s-]?)?\b[6-9]\d{9}\b/, 'phone number'],
  [/\b\d{4}\s?\d{4}\s?\d{4}\b/, 'Aadhaar-like number'],
]);

/** The kind of private detail in `text` ('email address', …), or null. */
export function privateDetail(text) {
  const hit = PRIVATE_DETAILS.find(([re]) => re.test(String(text ?? '')));
  return hit ? hit[1] : null;
}

// Text that leaves this PC for someone else's machine (an AI clip's shot goes to Kaggle) is held to more: a phone
// number written with a space or dash, a UPI ID, a PAN, a card number. Kept out of QC's on-screen check, where a
// broader net would stop videos on numbers that are not private.
// The numbers are matched with the spaces, dashes, dots and brackets between their digits taken out first, so
// "+91 987-654-3210", "09876543210" and "3782 822463 10005" are caught however they are written.
const MORE_PRIVATE_DETAILS = Object.freeze([
  [/(?:^|\D)(?:\+?91|0)?[6-9]\d{9}(?!\d)/, 'phone number'],
  [/\b[\w.-]{2,}@[a-z]{2,}\b(?!\.[a-z])/i, 'UPI ID'],
  [/\b[a-z]{5}\d{4}[a-z]\b/i, 'PAN number'],
  [/(?:^|\D)\d{13,19}(?!\d)/, 'card number'],
]);

/** Like privateDetail, with the stricter list for text sent off this PC. */
export function privateDetailStrict(text) {
  const raw = String(text ?? '');
  const squeezed = raw.replace(/(?<=\d)[\s().-]+(?=\d)/g, '');
  const hit = PRIVATE_DETAILS.find(([re]) => re.test(raw)) ?? MORE_PRIVATE_DETAILS.find(([re]) => re.test(squeezed));
  return hit ? hit[1] : null;
}
