import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditorAiPass } from '../src/web/api-editor-ai-pass.js';
import { phoneBlocked } from '../src/web/phone.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import * as ui from '../public/v5/features/edit/line-actions.js';
import { createLineActions } from '../public/v5/features/edit/edit.line-actions.js';
import { editApi } from '../public/v5/features/edit/edit.api.js';

// A media element that records what the audition does to it. A load finishes in a microtask unless `hold` is set.
function fakeVideo({duration=50,hold=false}={}) {
  const on={};
  const v={currentTime:0,duration,volume:.2,playbackRate:2,muted:true,paused:true,ended:false,src:'',srcs:[],hold,pauses:0,plays:0,
    addEventListener(type,fn,opts){(on[type]??=new Set()).add(fn);opts?.signal?.addEventListener('abort',()=>on[type].delete(fn),{once:true});},
    removeEventListener(type,fn){on[type]?.delete(fn);},
    emit(type){for(const fn of [...(on[type]??[])])fn({type,target:v});},
    pause(){v.paused=true;v.pauses+=1;},
    async play(){v.paused=false;v.plays+=1;},
    getAttribute(name){return name==='src'&&v.src?v.src:null;},
    removeAttribute(name){if(name==='src')v.src='';},
    load(){
      if(!v.src)return;
      const src=v.src;v.srcs.push(src);
      if(!v.hold)queueMicrotask(()=>{if(v.src===src)v.emit('loadedmetadata');});
    },
  };
  return v;
}
// A page root: `play` does not bubble, so the editor has to listen in the capture phase.
function fakeRoot() {
  const on=[];
  return {on,
    addEventListener(type,fn,opts){
      const entry={type,fn,capture:opts===true||opts?.capture===true};
      on.push(entry);
      opts?.signal?.addEventListener('abort',()=>on.splice(on.indexOf(entry),1),{once:true});
    },
    dispatch(type,target){for(const e of [...on])if(e.type===type)e.fn({type,target});}};
}
// The row of tools: `focused` is the tool that has the keyboard, `off` says the tools are switched off.
function fakeSlot() {
  const slot={innerHTML:'',focused:null,off:false,asked:[],
    contains:node=>node!=null&&(node===slot||node===slot.focused),
    setAttribute(){},
    querySelector(q){slot.asked.push(q);return slot.off?null:{focus(){page.activeElement=slot.focused;}};},
    focus(){page.activeElement=slot;},
  };
  return slot;
}
const page={activeElement:null}; // the part of `document` that the tools read
globalThis.document=page;
const flush=async()=>{for(let i=0;i<6;i+=1)await new Promise(r=>setImmediate(r));};
function harness({compare}={}) {
  const audio=fakeVideo(),win=fakeVideo(),main=fakeVideo();
  const els={'#e-audition-video':audio,'#e-winvideo':win,'#e-audition':{hidden:true},'#e-line-actions':fakeSlot()};page.activeElement=null;
  const state={recording:true,pkg:{takePlan:{lines:[{id:'l1',text:'Hello there',status:'kept'}]}},
    raw:{takes:{takes:[{id:'t1',url:'/files/one.mp4'},{id:'t2',url:'/files/two.mp4'}]}},draft:{rev:3,stale:false,history:[]}};
  const pair=[{id:'c1',takeId:'t1',start:1,end:3,gain:1,rate:1,text:'Hello there',current:true},
    {id:'c2',takeId:'t2',start:4,end:6,gain:1,rate:1,text:'Hello there'}];
  const tasks=[],stops=[],root=fakeRoot(),ac=new AbortController();
  const la=createLineActions({getState:()=>state,select:s=>els[s]??null,request:async step=>step==='compare'?(compare??{candidates:pair}):[],
    save(){},queue:t=>{tasks.push(t());},stopMain:()=>{main.pause();stops.push(1);},signal:ac.signal,root});
  return {la,audio,win,main,pane:els['#e-audition'],slot:els['#e-line-actions'],ac,root,stops,
    async compare(){la.draw();la.click({lineAction:'compare'});await Promise.all(tasks.splice(0));}};
}
test('the tool that has the keyboard keeps it when the row is drawn again, also after the tools were off', () => {
  const h=harness(),{slot}=h;
  h.la.draw();
  assert.deepEqual(slot.asked,[],'nobody was in the row: the focus is not touched');
  slot.focused={dataset:{lineAction:'compare'}};page.activeElement=slot.focused;
  h.la.draw();
  assert.match(slot.asked[0],/data-line-action="compare"/);
  assert.equal(page.activeElement,slot.focused);
  slot.off=true;h.la.draw();
  assert.equal(page.activeElement,slot,'the tools are off: the row itself holds the focus, never the page');
  slot.off=false;slot.asked.length=0;h.la.draw();
  assert.match(slot.asked[0],/data-line-action="compare"/,'the same tool gets it back');
  assert.equal(page.activeElement,slot.focused);
});
const BOTH={lineAction:'playBoth'};
const ONE='/files/one.mp4',TWO='/files/two.mp4';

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
test('B2 local audition has identical native gain and rate and stops at its bound', async () => {
  const video=fakeVideo();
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
});
test('B3 controls let the owner decline without sending a write', () => {
  const markup=String(ui.lineActionsView({lines:[{id:'one',text:'A sentence'}],lineId:'one',suggestions:[{id:'p',text:'um',why:'filler'}]}));
  assert.match(markup,/data-line-action="apply"/);
  assert.match(markup,/data-line-action="decline"/);
});
test('M1 "Listen to both" plays take 1, then take 2 only once take 1 has ended', async () => {
  const h=harness();await h.compare();
  assert.match(h.slot.innerHTML,/data-line-action="playBoth"[^>]*>Listen to both</);
  assert.match(h.slot.innerHTML,/data-line-action="play" data-choice="c1"/);
  h.la.click(BOTH);await flush();
  assert.deepEqual(h.audio.srcs,[ONE]);
  assert.equal(h.audio.currentTime,1);
  assert.equal(h.audio.volume,1);
  assert.equal(h.audio.playbackRate,1);
  await flush();
  assert.deepEqual(h.audio.srcs,[ONE]);
  h.audio.currentTime=3;h.audio.emit('timeupdate');await flush();
  assert.deepEqual(h.audio.srcs,[ONE,TWO]);
  assert.equal(h.audio.currentTime,4);
  assert.equal(h.audio.volume,1);
  assert.equal(h.audio.playbackRate,1);
  h.audio.currentTime=6;h.audio.emit('timeupdate');await flush();
  assert.ok(h.audio.paused);
  assert.deepEqual(h.audio.srcs,[ONE,TWO]);
});
test('M1 take 1 that runs to the end of its file still hands over to take 2', async () => {
  const h=harness();await h.compare();
  h.la.click(BOTH);await flush();
  h.audio.ended=true;h.audio.emit('ended');await flush();
  assert.deepEqual(h.audio.srcs,[ONE,TWO]);
});
test('M1 cancel or an error stops the chain; take 2 never starts after it', async () => {
  const a=harness();await a.compare();
  a.la.click(BOTH);await flush();
  a.la.click({lineAction:'cancel'});await flush();
  a.audio.currentTime=3;a.audio.emit('timeupdate');a.audio.emit('ended');await flush();
  assert.deepEqual(a.audio.srcs,[ONE]);
  assert.ok(a.audio.paused);
  const b=harness();await b.compare();
  b.la.click(BOTH);await flush();
  b.audio.hold=true;
  b.audio.currentTime=3;b.audio.emit('timeupdate');await flush();
  assert.deepEqual(b.audio.srcs,[ONE,TWO]);
  b.la.click({lineAction:'cancel'});await flush();
  b.audio.emit('loadedmetadata');await flush();
  assert.equal(b.audio.plays,1);
  const c=harness();await c.compare();
  c.la.click(BOTH);await flush();
  c.audio.emit('error');await flush();
  c.audio.currentTime=3;c.audio.emit('timeupdate');await flush();
  assert.deepEqual(c.audio.srcs,[ONE]);
  const d=harness();await d.compare();
  d.la.click(BOTH);await flush();
  d.audio.play=async()=>{throw Error('Cannot play')};
  d.audio.currentTime=3;d.audio.emit('timeupdate');await flush();
  assert.match(d.slot.innerHTML,/Cannot play/);
  assert.deepEqual(d.audio.srcs,[ONE,TWO]);
});
test('M2 a take audition pauses the section preview; playing the section preview closes the audition', async () => {
  const h=harness();await h.compare();
  h.win.paused=false;
  h.la.click({lineAction:'play',choice:'c1'});await flush();
  assert.ok(h.win.paused);
  assert.equal(h.stops.length,1);
  assert.equal(h.audio.paused,false);
  assert.equal(h.root.on.filter(e=>e.type==='play').every(e=>e.capture),true);
  h.root.dispatch('play',{id:'e-video'});
  assert.equal(h.audio.paused,false);
  h.root.dispatch('play',{id:'e-winvideo'});
  assert.ok(h.audio.paused);
  assert.equal(h.pane.hidden,true);
  h.ac.abort();
  assert.equal(h.root.on.length,0);
});
test('B2 closing or failing an audition never touches the main player or the section preview', async () => {
  const h=harness();await h.compare();
  h.la.click({lineAction:'play',choice:'c1'});await flush();
  const seen=()=>[h.win.pauses,h.win.plays,h.main.pauses,h.main.plays,h.stops.length];
  const before=seen();
  h.audio.emit('error');await flush();
  assert.deepEqual(seen(),before);
  await h.compare();
  h.la.click({lineAction:'play',choice:'c2'});await flush();
  const again=seen();
  h.la.click({lineAction:'cancel'});await flush();
  assert.deepEqual(seen(),again);
  assert.equal(h.win.plays+h.main.plays,0);
});
test('L9 close, cancel and a stopped load release the audition file', async () => {
  const h=harness();await h.compare();
  h.la.click({lineAction:'play',choice:'c1'});await flush();
  assert.equal(h.audio.getAttribute('src'),ONE);
  h.la.close();
  assert.equal(h.audio.getAttribute('src'),null);
  const v=fakeVideo();
  const a=ui.createAudition(v);
  v.src=ONE;v.load();
  await a.play({start:1,end:3,gain:1,rate:1});
  a.cancel();
  assert.equal(v.getAttribute('src'),null);
  const held=fakeVideo({hold:true}),stop=new AbortController();
  const aborted=ui.loadAudition(held,ONE,stop.signal);
  stop.abort();
  await assert.rejects(aborted,/cancelled/);
  assert.equal(held.getAttribute('src'),null);
  const bad=fakeVideo({hold:true});
  const failed=ui.loadAudition(bad,ONE,new AbortController().signal);
  bad.emit('error');
  await assert.rejects(failed,/could not be played/);
  assert.equal(bad.getAttribute('src'),null);
});
test('I1 the line action step is encoded in the URL', async () => {
  const calls=[];
  const api=async(method,path)=>{calls.push({method,path});return {};};
  await editApi(api).lineAction('c1','../x?y',{rev:1});
  await editApi(api).lineAction('c1','compare',{rev:1});
  assert.equal(calls[0].path,'/api/content/c1/editor/line-actions/'+encodeURIComponent('../x?y'));
  assert.equal(calls[1].path,'/api/content/c1/editor/line-actions/compare');
});
test('L8 compare says plainly when a take was too long to compare', async () => {
  const h=harness({compare:{candidates:[],tooLong:1}});await h.compare();
  assert.match(h.slot.innerHTML,/One take is too long to compare\./);
  const g=harness({compare:{candidates:[],tooLong:3}});await g.compare();
  assert.match(g.slot.innerHTML,/3 takes are too long to compare\./);
});
