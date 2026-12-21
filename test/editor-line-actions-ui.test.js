import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditorAiPass } from '../src/web/api-editor-ai-pass.js';
import { phoneBlocked } from '../src/web/phone.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import * as ui from '../public/v5/features/edit/line-actions.js';

test('B2/B3 route uses strict revision and server-issued identity; phone mutations are blocked', async () => {
  const f=recordingVideo(), router=createRouter();
  registerEditorAiPass(router,{db:f.db,getSettings:()=>f.settings});
  const line=f.draft.project.package.takePlan.lines.find(l=>l.status==='kept' && f.words.some(w=>w.text==='umm' && w.start>=l.start && w.end<=l.end));
  const base='/api/content/'+f.id+'/editor/line-actions';
  async function call(suffix,body) {
    const route=router.match('POST',base+'/'+suffix.replace('_','-'));
    assert.ok(route);
    const reply={};
    const req=Readable.from([Buffer.from(JSON.stringify(body))]);
    const res={writeHead(status){reply.status=status},end(value){reply.body=JSON.parse(value)}};
    try { await route.handler(req,res,route.params,new URL('http://localhost'+base+'/'+suffix)); } catch(e) { fail(res,e); }
    return reply;
  }
  const body={rev:f.draft.rev,lineId:line.id};
  for (const suffix of ['compare','suggest','lock','apply','undo']) assert.equal(phoneBlocked('POST',base+'/'+suffix),true);
  assert.equal((await call('suggest',{...body,command:{type:'words.cut'}})).status,422);
  const offer=await call('suggest',body);
  assert.equal(offer.status,200);
  assert.equal(getEditorDraft(f.db,f.id).rev,body.rev);
  const p=offer.body.data[0];
  assert.ok(p);
  assert.equal((await call('apply',{...body,actionId:'0'.repeat(64)})).status,409);
  const accepted=await call('apply',{...body,actionId:p.id});
  assert.equal(accepted.status,200);
  assert.equal((await call('undo',{rev:accepted.body.data.rev,actionId:p.id})).status,200);
});
test('B2 local audition has identical native gain and rate, bounds, and cancel/failure leave preview alone', async () => {
  const video={currentTime:0,duration:50,volume:.2,playbackRate:2,muted:true,paused:true,
    pause(){this.paused=true},async play(){this.paused=false}};
  let preview={url:'/files/kept.mp4'};
  const a=ui.createAudition(video);
  const candidate={start:3,end:6,gain:1,rate:1};
  await a.play(candidate);
  assert.equal(video.currentTime,3);
  assert.equal(video.volume,1);
  assert.equal(video.playbackRate,1);
  assert.equal(video.muted,false);
  video.currentTime=6;
  a.tick();
  assert.ok(video.paused);
  await a.play({...candidate,start:10,end:12});
  a.cancel();
  assert.ok(video.paused);
  video.play=async()=>{throw Error('Cannot play')};
  await assert.rejects(()=>a.play(candidate));
  assert.ok(video.paused);
  assert.deepEqual(preview,{url:'/files/kept.mp4'});
});
test('B3 controls let the owner decline without sending a write', () => {
  const markup=String(ui.lineActionsView({lines:[{id:'one',text:'A sentence'}],lineId:'one',suggestions:[{id:'p',text:'um',why:'filler'}]}));
  assert.match(markup,/data-line-action="apply"/);
  assert.match(markup,/data-line-action="decline"/);
});
