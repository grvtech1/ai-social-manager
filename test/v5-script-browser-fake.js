// App v5 P1B (PR B5): a fake server for the Script screen's API, for the browser test. It answers what the screen asks
// (GET looks, GET the video, PUT a look, POST plan, POST undo, POST hooks/choose, POST regenerate) from the shared fixture
// (test/fixtures/v5-script-looks.json), the way the real backend (P1B B3) answers, and records every call.
import fs from 'node:fs';

export const ID = 'cnt_fix';
const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const clone = (o) => JSON.parse(JSON.stringify(o));
const NONE_FRAME = { kind: 'none', url: null, text: null, real: false };
const FRAMES = {
  face: { kind: 'take', url: '/api/takes/ast_face01/frame?t=1', text: null, real: true },
  text: { kind: 'card', url: null, text: 'Tasks', real: true },
  screen: { kind: 'page', url: '/files/pages/gemini-tasks.png', text: null, real: true },
  '3d': { kind: 'sample', url: '/v5/looks/d3a.jpg', text: null, real: false },
  riso: { kind: 'sample', url: '/v5/looks/riso.jpg', text: null, real: false },
  clip: { kind: 'sample', url: '/v5/looks/clip.jpg', text: null, real: false },
};
const json = (status, body) => ({ status, body });
const ok = (data) => json(200, { ok: true, data, error: null });
const fail = (status, message, hint = '') => json(status, { ok: false, data: null, error: { message, hint, code: status === 409 ? 'conflict' : 'refused' } });

export function makeFake() {
  const f = { calls: [], data: clone(FIXTURE), approved: false, conflict: false };
  f.reset = ({ approved = false, canWrite = true, data = {}, hookUndo = false } = {}) => {
    f.calls = []; f.approved = approved; f.conflict = false;
    f.data = { ...clone(FIXTURE), canWrite, ...clone(data) };
    if (hookUndo) f.data.hookPick = { reason: f.data.hookPick.reason, undoId: 'pck_hookpick0001' };
  };
  const noScript = () => ({ ...clone(FIXTURE), script: { state: 'none', error: null, jobId: null }, lines: [], hooks: [], hookPick: null, lineCount: 0, unplanned: 0 });
  f.noScript = noScript;
  const line = (id) => f.data.lines.find((l) => l.lineId === id);
  const unplanned = () => f.data.lines.filter((l) => l.look === null).length;
  const setLook = (l, look, source, pickId) => Object.assign(l, { look, source, reason: source === 'ai' ? 'You say this to the camera.' : '', pickId, rev: l.rev + 1, frame: look ? FRAMES[look] : NONE_FRAME });

  f.handle = (method, pathname, search, bodyText) => {
    const body = bodyText ? JSON.parse(bodyText) : {};
    f.calls.push({ method, path: pathname, search, body });
    if (method === 'GET' && /^\/(api\/takes\/|files\/pages\/)/.test(pathname)) return { status: 200, type: 'image/svg+xml', raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="#d9d3c3"/></svg>') };
    if (method === 'GET' && pathname === `/api/content/${ID}/looks`) return ok(f.data);
    if (method === 'GET' && pathname === `/api/content/${ID}`) return ok({ item: { id: ID, state: 'scripted', approved_version_id: f.approved ? 'ver_1' : null } });
    let m = pathname.match(new RegExp(`^/api/content/${ID}/looks/([\\w-]+)$`));
    if (method === 'PUT' && m) {
      const l = line(m[1]);
      if (f.conflict) { setLook(l, 'clip', 'owner', null); return fail(409, 'This line was changed in another window.', 'The lines are read again.'); }
      if (!l || body.rev !== l.rev) return fail(409, 'This line was changed in another window.');
      setLook(l, body.look, 'owner', null);
      return ok({ line: clone(l) });
    }
    if (method === 'POST' && pathname === `/api/content/${ID}/looks/plan`) {
      const todo = f.data.lines.filter((l) => l.look === null);
      for (const l of todo) setLook(l, 'face', 'ai', 'pck_lookplan0001');
      f.data.unplanned = 0;
      return ok({ planned: todo.length, pickId: todo.length ? 'pck_lookplan0001' : null });
    }
    m = pathname.match(/^\/api\/ai-picks\/(pck_[a-z0-9]+)\/undo$/);
    if (method === 'POST' && m) {
      if (m[1] === 'pck_hookpick0001') {
        f.data.hooks = f.data.hooks.map((h) => ({ ...h, chosen: h.index === 1 }));
        f.data.hookPick = { reason: f.data.hookPick.reason, undoId: null };
        return ok({ pickId: m[1], kind: 'hook', restored: 1, kept: [], version: 3, approvalRevoked: f.approved });
      }
      const mine = f.data.lines.filter((l) => l.pickId === m[1]);
      for (const l of mine) Object.assign(l, { look: null, source: null, reason: '', pickId: null, rev: 0, frame: NONE_FRAME });
      f.data.unplanned = unplanned();
      return ok({ pickId: m[1], kind: 'look', restored: mine.length, kept: [] });
    }
    if (method === 'POST' && pathname === `/api/content/${ID}/hooks/choose`) {
      f.data.hooks = f.data.hooks.map((h) => ({ ...h, chosen: h.index === body.index }));
      return ok({ version: 2, unchanged: false, approvalRevoked: f.approved, captionChanged: false, waitingFor: null });
    }
    if (method === 'POST' && pathname === `/api/content/${ID}/regenerate`) {
      const fresh = clone(FIXTURE);
      fresh.lines = fresh.lines.map((l, i) => ({ ...l, narration: `New words for line ${i + 1}.`, ...(i === 1 || i === 6 ? { look: null, source: null, reason: '', pickId: null, rev: 0, frame: NONE_FRAME } : {}) }));
      fresh.unplanned = 2;
      f.data = fresh;
      return ok({ versionId: null });
    }
    return null;
  };
  return f;
}
