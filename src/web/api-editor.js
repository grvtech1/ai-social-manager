// Local editor routes. The central router supplies the same laptop-only mutation/CSRF checks as Studio.
import { ok, readJson } from './http.js';
import { applyEditorDraft, commandEditorDraft, editorTakeWords, getEditorDraft, getEditorHistoryItem, prepareEditorCommand, redoEditorDraft, resetEditorDraft, restoreEditorVersion, undoEditorDraft } from '../content/edit-drafts.js';
import { invalid } from '../core/errors.js';
import { assertEnabled } from '../content/edit-propose/job.js';
import { forScreen } from '../content/caption-anchor-context.js';

function bodyShape(body, keys) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !keys.includes(k))) throw invalid('The editor request has unknown fields');
  return body;
}
export function registerEditor(router,ctx) {
  const {db,getSettings} = ctx;
  router.get('/api/content/:id/editor',(req,res,{id}) => ok(res,{...forScreen(db,id,getEditorDraft(db,id)),takes:editorTakeWords(db,id)}));
  router.get('/api/content/:id/editor/history/:index',(req,res,{id,index},url) => {
    assertEnabled(getSettings()); // the Changes log belongs to Suggest edits: off = the same plain 404 as its routes
    ok(res,getEditorHistoryItem(db,id,index,url.searchParams.get('rev')));
  });
  router.post('/api/content/:id/editor/command',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,256*1024),['rev','command']);
    const prepared=await prepareEditorCommand(db,id,b.command);
    ok(res,forScreen(db,id,commandEditorDraft(db,id,b.rev,b.command,prepared)));
  });
  for (const [route,fn] of [['undo',undoEditorDraft],['redo',redoEditorDraft],['reset',resetEditorDraft]]) {
    router.post(`/api/content/:id/editor/${route}`,async(req,res,{id}) => {
      const b=bodyShape(await readJson(req,4096),['rev']);
      ok(res,forScreen(db,id,fn(db,id,b.rev)));
    });
  }
  router.post('/api/content/:id/editor/apply',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,4096),['rev']);
    ok(res,forScreen(db,id,applyEditorDraft(db,getSettings(),id,b.rev)));
  });
  router.post('/api/content/:id/editor/restore',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,4096),['rev','versionId']);
    if (typeof b.versionId !== 'string' || b.versionId.length > 60) throw invalid('Choose a saved version');
    ok(res,forScreen(db,id,restoreEditorVersion(db,getSettings(),id,b.rev,b.versionId)));
  });
}
