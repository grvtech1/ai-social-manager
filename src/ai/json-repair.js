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

const MAX_STARTS = 64; // '{' positions tried as an object start

/** The balanced {...} span that opens at `start`, string-aware (braces in strings are not structure), or null. */
function spanFrom(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

// '{' then a key or '}': where a JSON object starts (prose braces like "{title}" or "{ oops" do not look like this).
const looksLikeObjectStart = (text, at) => /^\{\s*["}]/.test(text.slice(at, at + 64));

/**
 * Candidate objects, in order: each balanced span, then the next '{' after it (never one inside it: a broken object is
 * not mined for an inner one). A never-closed prose brace is stepped over; a never-closed object start means a cut-off
 * answer, and nothing after it is offered, so a fragment of it can never pass for the answer.
 */
function* objectSpans(text) {
  let start = text.indexOf('{');
  for (let n = 0; start >= 0 && n < MAX_STARTS; n += 1) {
    const span = spanFrom(text, start);
    if (span) {
      yield span;
      start = text.indexOf('{', start + span.length);
    } else if (looksLikeObjectStart(text, start)) {
      return;
    } else {
      start = text.indexOf('{', start + 1);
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
