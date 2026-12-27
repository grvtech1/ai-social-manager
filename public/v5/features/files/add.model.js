// UI3 "Your files": the rules of adding one file, without a DOM. Only pictures, screen recordings, AI clips and music are
// added here (takes and voice start work, so they stay on Record). The limits and types are the server's (api-content.js).
import { FILES as F } from '../../strings/en.files.js';
import { fmt } from '../../strings/en.js';

const A = F.adding;
export const MAX_BYTES = Object.freeze({ screenshot: 15e6, image: 15e6, screen_recording: 250e6, ai_video: 300e6, music: 60e6 });
const KINDS_OF = Object.freeze({
  png: ['screenshot', 'image'], jpg: ['screenshot', 'image'], jpeg: ['screenshot', 'image'],
  mp4: ['screen_recording', 'ai_video'], mov: ['screen_recording', 'ai_video'], webm: ['screen_recording', 'ai_video'],
  mp3: ['music'], wav: ['music'], m4a: ['music'],
});
const accept = (exts) => exts.map((ext) => `.${ext}`).join(',');
export const ACCEPT = accept(Object.keys(KINDS_OF));
export const RIGHTS = Object.freeze(['owned', 'cc', 'licensed']);

export const extensionOf = (name) => String(name ?? '').toLowerCase().split('.').pop();
export const kindsOf = (name) => KINDS_OF[extensionOf(name)] ?? [];
export const megabytes = (bytes) => (bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0);
export const sizeText = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${megabytes(bytes)} MB`);
export const previewKind = (name) => ({ screenshot: 'image', screen_recording: 'video', music: 'audio' })[kindsOf(name)[0]] ?? '';

/** Why a chosen file cannot be added at all, or '' when it can. */
export function fileProblem(file) {
  const kinds = kindsOf(file.name);
  if (!kinds.length) return fmt(A.errors.type, { name: file.name });
  if (!(file.size > 0)) return fmt(A.errors.empty, { name: file.name });
  const max = Math.max(...kinds.map((kind) => MAX_BYTES[kind]));
  return file.size > max ? fmt(A.errors.big, { name: file.name, size: megabytes(file.size), max: megabytes(max) }) : '';
}

/** For his words in the Edit screen: one file at a time, and one that can be seen (add.route.js `only`). */
export const ONLY_SEEN = Object.freeze({
  accept: accept(Object.keys(KINDS_OF).filter((ext) => !KINDS_OF[ext].includes('music'))),
  problem: (file) => (kindsOf(file.name).includes('music') ? fmt(A.errors.unseen, { name: file.name }) : fileProblem(file)),
});

/** A clipboard picture has no real name ("image.png"): it gets one that says when it was pasted. */
export function pastedName(type, now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const when = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  return fmt(A.pasted, { when }).replace(/\.png$/, type === 'image/jpeg' ? '.jpg' : '.png');
}

const text = (value) => String(value ?? '').trim();

/**
 * The form as it stands -> { field: message } of what is missing, {} when it can be sent.
 * values = { kind, rights, license, credit, generator, rules, youtube, instagram }.
 */
export function problemsOf(values, file) {
  const problems = {};
  if (!kindsOf(file.name).includes(values.kind)) problems.kind = A.errors.kind;
  else if (file.size > MAX_BYTES[values.kind]) problems.kind = fmt(A.errors.big, { name: file.name, size: megabytes(file.size), max: megabytes(MAX_BYTES[values.kind]) });
  if (!RIGHTS.includes(values.rights)) problems.rights = A.errors.whose;
  else if (values.rights !== 'owned') {
    if (!text(values.license)) problems.license = A.errors.license;
    if (!text(values.credit)) problems.credit = A.errors.credit;
  }
  if (values.kind === 'ai_video') {
    if (!text(values.generator)) problems.generator = A.errors.generator;
    if (!values.rules) problems.rules = A.errors.rules;
  }
  if (values.kind === 'music' && !values.youtube && !values.instagram) problems.where = A.errors.where;
  return problems;
}

/** What goes into the address of POST /api/assets. Licence and credit only where the file is not his own. */
export function paramsOf(values, file) {
  const own = values.rights === 'owned';
  return {
    kind: values.kind,
    usage_rights: values.rights,
    filename: file.name,
    ...(own ? {} : { license: text(values.license), attribution: text(values.credit) }),
    ...(values.kind === 'ai_video' ? { rules_ok: '1', generator: text(values.generator) } : {}),
    ...(values.kind === 'music' ? { platforms: ['youtube', 'instagram'].filter((p) => values[p]).join(',') } : {}),
  };
}
