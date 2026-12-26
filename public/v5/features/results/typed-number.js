// Results: a number as he types or copies it. Pure.

// What Studio shows when a number is copied: plain digits, or thousands groups (2,400 and 1,20,000), then a % on the percent boxes. Nothing else.
const PLAIN = /^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})*,\d{3})(?:\.\d+)?$/;
export const numberOf = (f, text) => {
  const plain = f.percent ? text.replace(/\s*%$/, '') : text;
  return PLAIN.test(plain) ? Number(plain.replaceAll(',', '')) : null;
};
