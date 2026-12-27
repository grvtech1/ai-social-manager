import {ok,readJson} from './http.js';
import {editorMedia,listEditorPresets,saveEditorPreset,packageEditorProject} from '../content/editor-library.js';
import {invalid,conflict} from '../core/errors.js';
import {editorCaptions} from '../content/editor-preview.js';
import {currentVersion,latestRender} from '../content/store.js';
import {enqueue} from '../jobs/queue.js';
import {sha256} from '../core/util.js';
import {getEditorDraft} from '../content/edit-drafts.js';
import {musicLevel} from '../content/music-level.js';
import {captionStill} from '../content/caption-still.js';

export function registerEditorResources(router,{db,getSettings}) {
  router.get('/api/editor/media',(req,res,params,url) => {
    const query = url ?? new URL(req.url,'http://127.0.0.1');
    ok(res,editorMedia(db,{contentId:query.searchParams.get('contentId'),query:query.searchParams.get('q') ?? '',kind:query.searchParams.get('kind')}));
  });
  router.get('/api/editor/presets',(req,res) => ok(res,listEditorPresets(db)));
  // How loud a tune lies under his voice in this draft (Edit plays it so before he takes it).
  router.get('/api/content/:id/editor/music-level',async(req,res,{id},url) => {
    const q=url.searchParams;
    ok(res,await musicLevel(db,getSettings(),id,{pkg:getEditorDraft(db,id).project.package,assetId:q.get('assetId'),takeId:q.get('takeId')}));
  });
  // Captions and sound: one caption as the video will burn it, over a picture of this video (read only).
  router.get('/api/content/:id/editor/caption-still',(req,res,{id}) => ok(res,captionStill(db,getSettings(),id)));
  router.get('/api/content/:id/editor/captions',(req,res,{id})=>ok(res,editorCaptions(db,id)));
  router.post('/api/content/:id/editor/range',async(req,res,{id})=>{
    const b=await readJson(req,4096);
    const version=currentVersion(db,id);
    if(!version || version.id!==b.versionId || !Number.isFinite(b.from)||!Number.isFinite(b.to)||b.from<0||b.to<=b.from||b.to-b.from>30)throw invalid('Choose up to 30 seconds of the current full render');
    const render=latestRender(db,version.id);
    if(!render||render.status!=='succeeded')throw conflict('Render the full video first.','Render');
    if(!Number.isFinite(render.duration_s))throw conflict('The full render has no known length yet.','Render');
    if(b.to>render.duration_s+0.001)throw invalid(`Choose a range within the render duration (${render.duration_s.toFixed(1)} s)`);
    ok(res,{job:enqueue(db,{type:'editor.range',payload:{contentId:id,versionId:version.id,renderId:render.id,videoSha256:render.video_sha256,from:b.from,to:b.to},idempotencyKey:`editor-range:${render.id}:${render.video_sha256}:${sha256(JSON.stringify([b.from,b.to]))}`,maxAttempts:1})});
  });
  router.post('/api/content/:id/editor/range-draft', async (req, res, { id }) => {
    const b = await readJson(req, 4096);
    const version = currentVersion(db, id);
    if (!version || version.id !== b.versionId) throw invalid('Send the current versionId');
    const render = latestRender(db, version.id);
    if (!render || render.status !== 'succeeded') throw conflict('Render the full video first.', 'Render');
    const sceneCount = getEditorDraft(db, id).project.package.scenes.length;
    if (!Number.isInteger(b.sceneFrom) || !Number.isInteger(b.sceneTo) || b.sceneFrom < 0 || b.sceneTo < b.sceneFrom || b.sceneTo >= sceneCount) throw invalid(`Choose a scene range within 0–${sceneCount - 1}`);
    const idem = `range-draft:${version.id}:${b.sceneFrom}:${b.sceneTo}`;
    ok(res, { job: enqueue(db, { type: 'editor.range-draft', payload: { contentId: id, versionId: version.id, sceneFrom: b.sceneFrom, sceneTo: b.sceneTo }, idempotencyKey: idem, maxAttempts: 1 }) });
  });
  router.post('/api/editor/presets',async(req,res) => ok(res,saveEditorPreset(db,await readJson(req,32768))));
  router.post('/api/content/:id/editor/package',async(req,res,{id}) => {
    const b=await readJson(req,4096);
    if (Object.keys(b).some(k=>!['includeMedia','versionId'].includes(k)) || b.includeMedia !== undefined && typeof b.includeMedia !== 'boolean') throw invalid('Choose whether to include the used media');
    ok(res,await packageEditorProject(db,id,b));
  });
}
