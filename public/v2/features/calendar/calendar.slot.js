// R4-V2 P6-CAL wave 4: the rules behind the Edit slot and Pick topic sheets. Pure: no DOM, no network. The calls are the v1 ones
// (public/js/views/calendar.js): PUT /api/calendar/:id with { topic_id } or with { title, hook, date, status, notes }.
// The checks run before anything is sent; the server checks again (src/planning/calendar.js updateSlot).
import { isHinglish } from '../ideas/ideas.model.js';

export const STATUSES = Object.freeze(['planned', 'in_production', 'done', 'skipped']);
const OPTION_MAX = 90;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The values the Edit sheet starts with, from a plan item of the week. */
export const slotForm = (item) => ({ title: item.title ?? '', hook: item.hook ?? '', notes: item.notes ?? '', date: item.date ?? '', status: item.status ?? 'planned' });

function realDate(text) {
  const m = DATE.exec(String(text ?? ''));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
}

/** { title?: 'empty', date?: 'bad', status?: 'bad' }: only the fields that are wrong. */
export function slotProblems(values) {
  return {
    ...(String(values.title ?? '').trim() === '' ? { title: 'empty' } : {}),
    ...(realDate(values.date) ? {} : { date: 'bad' }),
    ...(STATUSES.includes(values.status) ? {} : { status: 'bad' }),
  };
}

/** The body of PUT /api/calendar/:id: the five fields v1 sent, trimmed. */
export const slotPatch = (values) => ({ title: values.title.trim(), hook: values.hook.trim(), date: values.date, status: values.status, notes: values.notes.trim() });

const cut = (text) => (text.length > OPTION_MAX ? `${text.slice(0, OPTION_MAX - 1).trimEnd()}…` : text);

/** The topic list of the Pick topic sheet, in the server's order (best score first): [{ value, label, lang }]. */
export function topicOptions(topics) {
  return (Array.isArray(topics) ? topics : []).map((t) => ({ value: t.id, label: cut(t.pillar ? `${t.title} · ${t.pillar}` : String(t.title)), lang: isHinglish(t.title) ? 'hi-Latn' : '' }));
}
