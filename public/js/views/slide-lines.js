// Template slide parts that the slide editor shows as plain lines, and back:
//   chat messages  "in | Beta, shaadi kab? | 9:41 PM"  (or "out | …" for yours; the time is optional)
//   timeline       "18 JULY | Test mein AI pahuncha"   ("!" in front marks the turning point)
// Pure functions (no page access), so the tests can check every round trip.

const looksLikeTime = (s) => /^\d{1,2}[:.]\d{2}(\s?[ap]\.?m\.?)?$/i.test(s);

/** Chat messages as editor lines. */
export function messageLines(messages = []) {
  return messages.map((m) => [m.from, m.text, m.time].filter((x) => x != null && x !== '').join(' | ')).join('\n');
}

/**
 * Editor lines back into chat messages. The last part is the time only when it looks like one ("9:41 PM"), so a "|"
 * inside a message stays in it; a line without "in |" or "out |" is their message as written.
 */
export function parseMessages(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const parts = l.split('|').map((x) => x.trim());
    const who = parts[0].toLowerCase();
    if (parts.length < 2 || (who !== 'in' && who !== 'out')) return { from: 'in', text: l, time: null };
    const rest = parts.slice(1);
    const time = rest.length >= 2 && looksLikeTime(rest.at(-1)) ? rest.at(-1) : null;
    return { from: who, text: (time ? rest.slice(0, -1) : rest).join(' | '), time };
  });
}

/** Timeline events as editor lines. */
export function eventLines(events = []) {
  return events.map((e) => `${e.key ? '!' : ''}${e.when} | ${e.text}`).join('\n');
}

/** Editor lines back into timeline events ("!" marks the turning point; text after the first "|"). */
export function parseEvents(text) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const key = l.startsWith('!');
    const [when, ...rest] = l.replace(/^!\s*/, '').split('|');
    return { when: when.trim(), text: rest.join('|').trim(), ...(key ? { key: true } : {}) };
  });
}
