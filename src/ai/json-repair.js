// JSON repair for structured output. Free models often wrap the object in a markdown fence, add a sentence before or
// after it, mention {placeholders} in prose, or leave a trailing comma. This finds the first JSON object that parses
// and repairs only trailing commas. A cut-off answer is not guessed at: it gives null (the caller says "not valid
// JSON" and the job may retry). The schema check stays with the caller.

const MAX_SCAN = 500_000; // characters; an answer is a few thousand tokens

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function parseObject(text) {
  try {
    const v = JSON.parse(text);
    return isObject(v) ? v : null;
  } catch {
    return null;
  }
}

/** The text without commas that stand right before a closing } or ] (outside strings). */
function dropTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

const parseRepaired = (text) => parseObject(text) ?? parseObject(dropTrailingCommas(text));

/** Each balanced top-level {...} span in the text, in order (string-aware: braces in strings are not structure). */
function* objectSpans(text) {
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"' && depth > 0) inString = true;
    else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) yield text.slice(start, i + 1);
    }
  }
}

/** The first JSON object in a model's answer, or null. */
export function extractJsonObject(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_SCAN) return null;
  const whole = parseRepaired(text.trim());
  if (whole) return whole;
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  const outer = parseRepaired(text.slice(first, last + 1));
  if (outer) return outer;
  for (const span of objectSpans(text)) {
    const found = parseRepaired(span);
    if (found) return found;
  }
  return null;
}
