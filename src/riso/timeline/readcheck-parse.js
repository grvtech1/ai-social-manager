// Parse stdout from lemo's readcheck.mjs into a structured result.
// readcheck.mjs prints lines like:
//   OK  <id>  at <t>s  <n> chars  need <x.xx>s  got <y.yy>s  "text..."
//   BAD <id>  at <t>s  never fully visible (...)  "text..."
// and exits 0 (all pass), 1 (some fail), or 2 (couldn't run / no TEXTS).
// Returns a frozen { ok: boolean, total: number, lines: Array<frozen> }.

/** Regex for a standard OK/BAD line. */
const LINE_RE = /^(OK |BAD)\s+(\S+)\s+at\s+([\d.]+)s/;

/**
 * Parse readcheck stdout into a structured result.
 * @param {string} stdout      - full stdout from readcheck.mjs
 * @param {number} exitCode    - process exit code (0, 1, or 2)
 * @returns {Readonly<{ ok: boolean, total: number, lines: ReadonlyArray }>}
 */
export function parseReadcheck(stdout, exitCode) {
  if (exitCode === 2 || !stdout?.trim()) {
    return Object.freeze({ ok: false, total: 0, lines: Object.freeze([]) });
  }

  const lines = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const m = LINE_RE.exec(raw);
    if (!m) continue;
    const status = m[1].trim() === 'OK' ? 'ok' : 'bad';
    const id = m[2];
    const t = parseFloat(m[3]);

    // Parse "need X.XXs  got Y.YYs" for OK/BAD lines (may be missing for "never fully visible")
    const needM = /need\s+([\d.]+)s/.exec(raw);
    const gotM = /got\s+([\d.]+)s/.exec(raw);
    // Parse the text excerpt at the end (quoted string)
    const textM = /"([^"]*)"/.exec(raw);

    lines.push(Object.freeze({
      id,
      status,
      t,
      need: needM ? parseFloat(needM[1]) : null,
      got: gotM ? parseFloat(gotM[1]) : null,
      text: textM ? textM[1] : '',
    }));
  }

  const ok = exitCode === 0 && lines.length > 0 && lines.every((l) => l.status === 'ok');
  return Object.freeze({ ok, total: lines.length, lines: Object.freeze(lines) });
}
