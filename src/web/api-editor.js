// Local editor routes. The central router supplies the same laptop-only mutation/CSRF checks as Studio.
import { ok, readJson } from './http.js';
import { applyEditorDraft, commandEditorDraft, commandsEditorDraft, editorTakeWords, getEditorDraft, getEditorHistoryItem, prepareEditorCommand, prepareEditorCommands, redoEditorDraft, resetEditorDraft, restoreEditorVersion, undoEditorDraft } from '../content/edit-drafts.js';
import { invalid } from '../core/errors.js';
import { offerFor } from './api-editor-first.js';
import { lineWords } from '../content/edit-line-words.js';
import { forScreen } from '../content/caption-anchor-context.js';

// What a screen that shows several takes as one sends together: one change in each take it covers.
const TOGETHER = /^(words\.cut|lines?\.decision|line\.take|insert\.(set|clear)|caption\.line|effect\.(set|move|clear)|speed\.range)$/;

function bodyShape(body, keys) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !keys.includes(k))) throw invalid('The editor request has unknown fields');
  return body;
}
export function registerEditor(router,ctx) {
  const {db,getSettings} = ctx;
  router.get('/api/content/:id/editor',async(req,res,{id}) => ok(res,{...forScreen(db,id,getEditorDraft(db,id)),takes:editorTakeWords(db,id),...(req.viaPhone?{}:await offerFor(ctx,id))}));
  // The words before and after one step of his own edit ("What changed"): no switch. Suggest edits has its own routes behind it.
  router.get('/api/content/:id/editor/history/:index',(req,res,{id,index},url) => ok(res,getEditorHistoryItem(db,id,index,url.searchParams.get('rev'))));
  // Read only: would these words of a take hold that line? Asked before line.take is sent.
  router.get('/api/content/:id/editor/line-words',(req,res,{id},url) => {
    const q=url.searchParams;
    ok(res,lineWords(db,id,{lineId:q.get('lineId'),takeId:q.get('takeId'),firstWord:Number(q.get('firstWord')),lastWord:Number(q.get('lastWord'))}));
  });
  router.post('/api/content/:id/editor/command',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,256*1024),['rev','command']);
    const prepared=await prepareEditorCommand(db,id,b.command);
    ok(res,forScreen(db,id,commandEditorDraft(db,id,b.rev,b.command,prepared)));
  });
  // All or nothing, one history entry, one Undo.
  router.post('/api/content/:id/editor/commands',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,256*1024),['rev','commands']);
    if (!Array.isArray(b.commands) || !b.commands.every(c => TOGETHER.test(c?.type))) throw invalid('Only cuts, takes, inserts, captions, effects and speeds can be sent together');
    const prepared=await prepareEditorCommands(db,b.commands);
    ok(res,forScreen(db,id,commandsEditorDraft(db,id,{commands:b.commands,by:'owner',expectedRev:b.rev},{kind:'roll',prepared})));
  });
  for (const [route,fn] of [['undo',undoEditorDraft],['redo',redoEditorDraft],['reset',resetEditorDraft]]) {
    router.post(`/api/content/:id/editor/${route}`,async(req,res,{id}) => {
      const b=bodyShape(await readJson(req,4096),['rev']);
      ok(res,forScreen(db,id,fn(db,id,b.rev)));
    });
  }
  router.post('/api/content/:id/editor/apply',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,4096),['rev','make']);
    if (b.make !== undefined && b.make !== 'full') throw invalid('The editor request has unknown fields');
    ok(res,forScreen(db,id,applyEditorDraft(db,getSettings(),id,b.rev,{make:b.make})));
  });
  router.post('/api/content/:id/editor/restore',async(req,res,{id}) => {
    const b=bodyShape(await readJson(req,4096),['rev','versionId']);
    if (typeof b.versionId !== 'string' || b.versionId.length > 60) throw invalid('Choose a saved version');
    ok(res,forScreen(db,id,restoreEditorVersion(db,getSettings(),id,b.rev,b.versionId)));
  });
}
