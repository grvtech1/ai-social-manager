// RFC 4180 CSV: quoted fields, escaped quotes, embedded commas and newlines, UTF-8 BOM.
import { invalid } from './errors.js';

export function parseCsv(text, { maxRows = 20_000 } = {}) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.some((x) => x.trim() !== '')) rows.push(row);
    if (rows.length > maxRows) throw invalid(`CSV has more than ${maxRows} rows`);
    row = [];
  };
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      endRow();
    } else field += c;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}

/** Rows of objects keyed by the header row (header text kept as-is). */
export function csvObjects(text, opts) {
  const [header, ...rows] = parseCsv(text, opts);
  if (!header) throw invalid('The CSV is empty');
  return { header, rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}

// Cells starting with = + - @ are formulas in Excel/Sheets: neutralise them (CSV injection).
const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (rows) => `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
