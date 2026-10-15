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
