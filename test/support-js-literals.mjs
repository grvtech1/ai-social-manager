// The string literals of a JavaScript file, comments and regular expressions left out. For tests that read what the server says.
// A template literal comes back as one text with "…" where a ${value} stands; the code inside the ${} is read on its own.
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%<>~^}]|\b(?:return|typeof|case|in|of|throw|else|do))\s*$/;

export function jsLiterals(source) {
  const found = [];
  let at = 0;

  const string = (quote) => {
    let text = '';
    for (at += 1; at < source.length && source[at] !== quote && source[at] !== '\n'; at += 1) {
      if (source[at] === '\\') at += 1;
      text += source[at];
    }
    found.push(text);
  };

  const template = () => {
    let text = '';
    for (at += 1; at < source.length && source[at] !== '`'; at += 1) {
      if (source[at] === '\\') { at += 1; text += source[at]; continue; }
      if (source[at] === '$' && source[at + 1] === '{') { at += 2; code('}'); text += '…'; continue; }
      text += source[at];
    }
    found.push(text);
  };

  const regex = () => {
    let inClass = false;
    for (at += 1; at < source.length && source[at] !== '\n'; at += 1) {
      if (source[at] === '\\') at += 1;
      else if (source[at] === '[') inClass = true;
      else if (source[at] === ']') inClass = false;
      else if (source[at] === '/' && !inClass) return;
    }
  };

  // reads code up to the `end` brace of a ${}, or to the end of the file
  function code(end) {
    let depth = 0;
    let seen = '';
    for (; at < source.length; at += 1) {
      const c = source[at];
      if (c === end && depth === 0) return;
      if (c === '/' && source[at + 1] === '/') { while (at < source.length && source[at + 1] !== '\n') at += 1; continue; }
      if (c === '/' && source[at + 1] === '*') { at = source.indexOf('*/', at + 2) + 1 || source.length; continue; }
      if (c === '\'' || c === '"') string(c);
      else if (c === '`') template();
      else if (c === '/' && BEFORE_REGEX.test(seen)) regex();
      else if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      seen = (seen + c).slice(-12);
    }
  }

  code(null);
  return found;
}
