// Only the approve folder may call the approval endpoint. Review can request checks, make a video, cancel waiting work, confirm a source and have one page read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const V5 = path.resolve(import.meta.dirname, '../public/v5');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name);
  return e.isDirectory() ? files(full) : e.name.endsWith('.js') ? [full] : [];
});
const rel = (f) => path.relative(V5, f).split(path.sep).join('/');
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
const IMPORTS = /\b(?:import\s*(?:\(\s*)?|from\s*)['"][^'"]+['"]/g;
const noImports = (src) => src.replace(IMPORTS, '');
const noStrings = (src) => src.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");

test('only features/approve/ names the approve endpoint or calls an approve function', () => {
  const calls = /\/api\/[^'"`\s]*approve|\.approve\s*\(|postApprove/;
  // The picture plan has its own approval (it starts making the video, never posting). The one call that sends it and the one
  // press that uses it are allowed, each once, in their own file; nothing else in them.
  // An idea draft the app wrote has its own yes too: it only joins his idea list, nothing is made or posted.
  const OWN = {
    'features/plan/plan.api.js': "api('POST', `/api/content/${enc(id)}/storyboard/approve`, { versionId })",
    'features/plan/plan.actions.js': 'calls.approve(id, open.versionId)',
    'features/ideas/ideas.api.js': "api('POST', `/api/ideas/drafts/${enc(id)}/approve`)",
  };
  const source = (f) => {
    const src = noImports(noComments(fs.readFileSync(f, 'utf8')));
    const allowed = OWN[rel(f)];
    if (!allowed) return src;
    assert.ok(src.includes(allowed), allowed);
    return src.replace(allowed, '');
  };
  const hits = files(V5).filter((f) => !rel(f).startsWith('features/approve/')).filter((f) => calls.test(source(f)));
  assert.deepEqual(hits.map(rel), []);
});

test('Review has no approve identifier and only the four requests that make a video or stop that, the source confirmation, the page read for Facts you said and his own notes can write', () => {
  const dir = path.join(V5, 'features/review');
  const own = files(dir).filter((f) => path.basename(f) !== 'review.slots.js');
  assert.ok(own.length >= 4, 'the review files are there');
  for (const f of own) {
    const src = noImports(noComments(fs.readFileSync(f, 'utf8')));
    assert.doesNotMatch(noStrings(src), /\b(?:approve|acknowledged)\b/, rel(f));
    assert.doesNotMatch(src, /\/approve['"`/?]/, rel(f));
    let rest = src;
    if (rel(f) === 'features/review/remake.api.js') {
      for (const call of [
        "api('POST', `/api/content/${encodeURIComponent(id)}/regenerate`, { stage })",
        "api('POST', `/api/jobs/${encodeURIComponent(id)}/cancel`, {})",
        "api('POST', `/api/content/${encodeURIComponent(id)}/make-video`, {})", // the finished video of the version he has: approves and posts nothing
        "api('POST', `/api/content/${encodeURIComponent(id)}/editor/apply`, { rev, make: 'full' })", // Edit's own "Next: Check": a new version, which has no OK
      ]) {
        assert.ok(rest.includes(call), call);
        rest = rest.replace(call, '');
      }
    }
    if (rel(f) === 'features/review/sources.api.js') {
      const call = "api('POST', `/api/content/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}/confirm`, { expectedVersionId })";
      assert.ok(rest.includes(call), call);
      rest = rest.replace(call, '');
    }
    if (rel(f) === 'features/review/facts.api.js') {
      const call = "api('POST', `/api/content/${encodeURIComponent(id)}/said-facts`, { url })"; // reads one page; approves and posts nothing
      assert.ok(rest.includes(call), call);
      rest = rest.replace(call, '');
    }
    if (rel(f) === 'features/review/video-notes.api.js') { // his notes on the video and nothing else: approves and posts nothing
      assert.ok(rest.includes('const base = `/api/content/${encodeURIComponent(id)}/notes`;'));
      assert.ok(rest.includes('const one = (noteId) => `${base}/${encodeURIComponent(noteId)}`;'));
      for (const call of ["api('POST', base, body)", "api('PUT', one(noteId), { text })", "api('DELETE', one(noteId))", "api('POST', `${one(noteId)}/answer`, body)"]) {
        assert.ok(rest.includes(call), call);
        rest = rest.replace(call, '');
      }
    }
    assert.doesNotMatch(rest, /['"`](?:POST|PUT|PATCH|DELETE)['"`]/i, rel(f));
  }
});

test('the scan finds what it must', () => {
  assert.match(noImports("api('POST', `/api/content/${id}/approve`)"), /\/api\/[^'"`\s]*approve/);
  assert.equal(/\/api\/[^'"`\s]*approve/.test(noImports("import { x } from '../approve/approve.view.js';")), false);
  assert.match(noStrings('const approve = 1;'), /\bapprove\b/);
  assert.doesNotMatch(noStrings("const t = 'Approved, version 3';"), /\bapprove\b/);
});
