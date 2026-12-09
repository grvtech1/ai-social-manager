// App v5: a tiny HTML builder. Every value is escaped unless it is wrapped in raw() (markup this app built itself).
// Pure: no DOM, so the views run under node --test. Never put a style attribute in markup (the CSP blocks it).
const ENTITIES = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });

/** Escapes text for HTML content and attribute values. */
export const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ENTITIES[c]);

class Raw {
  constructor(text) { this.text = text; Object.freeze(this); }
  toString() { return this.text; }
}

/** Marks app-built markup as safe to insert as is. */
export const raw = (text) => new Raw(String(text));

const part = (value) => {
  if (value instanceof Raw) return value.text;
  if (Array.isArray(value)) return value.map(part).join('');
  if (value === null || value === undefined || value === false) return '';
  return esc(value);
};

/** Tagged template: html`<b>${text}</b>` -> Raw, with each value escaped (arrays joined, null/undefined/false dropped). */
export const html = (strings, ...values) => raw(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ''), ''));
