// The Editor card on the video page (28 Oct 2026): the editing tabs left the page, the card is the way into the
// full-screen editor. Real browser: six step chips link to #/editor/<id>?step=<key>, a waiting draft shows on the card,
// approved videos warn, published videos show the card without links, and ?step= opens that step in the editor.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {freshDb,settingsFor} from './helpers.js';
import {createContentItem,addVersion,currentVersion} from '../src/content/store.js';
import {packageFromIdea} from '../src/scripting/template.js';
import {getIdea} from '../src/research/ideas.js';
import {commandEditorDraft,getEditorDraft} from '../src/content/edit-drafts.js';
import {createRouter,ok,fail,serveFile,send} from '../src/web/http.js';
import {registerEditor} from '../src/web/api-editor.js';
import {registerEditorResources} from '../src/web/api-editor-resources.js';
import {paths} from '../src/config.js';
import {launchBrowser,locateBrowser} from '../src/media/cdp.js';

const PAGE='<!doctype html><html><head><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head><body><main id="view"></main><div id="toasts"></div><script type="module" src="/fixture.js"></script></body></html>';
// window.card(state, fresh) draws the card (fresh = the page was just opened); window.editorCalls counts draft
// reads; window.openEditor(step) runs the real #/editor route render
const FIXTURE="import {api,state,mount} from '/js/lib.js';import {editorEntryCard,wireEditorEntry} from '/js/views/studio-editor-entry.js';import {render} from '/js/views/editor.js';"
  +"window.editorCalls=0;const f0=window.fetch;window.fetch=(u,...a)=>{if(/\\/editor$/.test(String(u)))window.editorCalls++;return f0(u,...a);};"
  +"window.cardWith=async(s,urls)=>{const f=await api('GET','/api/fixture');mount(document.getElementById('view'),editorEntryCard({...f.detail.item,state:s},urls));};"
  +"window.card=async(s,fresh=true)=>{const f=await api('GET','/api/fixture');const LOCKED=new Set(['uploading','published']);const urls=LOCKED.has(s)?{}:{video:'/v.mp4'};const item={...f.detail.item,state:s};const box=document.getElementById('view');mount(box,editorEntryCard(item,urls));wireEditorEntry(box,item,()=>true,{fresh});};"
  +"window.openEditor=async(step)=>{const f=await api('GET','/api/fixture');state.settings=f.settings;await render(document.getElementById('view'),[f.detail.item.id],{step});window.editorReady=true;};"
  +"window.fixtureReady=true;";

test('studio.js: the editing tabs moved to the editor and a stale remembered tab falls back',()=>{
  const src=fs.readFileSync(path.join(paths.public,'js/views/studio.js'),'utf8');
  const names=src.match(/const names = \[(.*)\];/)?.[1]??'';
  for(const gone of ['editroom','delivery','cover','hooks'])assert.doesNotMatch(names,new RegExp(`'${gone}'`),`${gone} tab should live in the editor now`);
  for(const kept of ['aiedit','fullai','qc','script','metadata','sources','history','dm-offer'])assert.match(names,new RegExp(`'${kept}'`));
  assert.match(src,/names\.some\(\(\[k\]\) => k === saved\)/,'a remembered tab that no longer exists must not be shown');
  // C2 Slice 1: editor entry card moved off the video page; Edit video button in production-row carries the guard
  assert.match(src,/canEditVideo\(\{ urls \}\)/,'production-row Edit video button must use canEditVideo({ urls }) guard');
  // The raw content_items row has no render/urls (31 Oct review HIGH): the publish guard must get the detail's render + urls.
  assert.match(src,/canPublish\(\{ render: r, urls \}\)/);
  assert.doesNotMatch(src,/canPublish\(item\)|canEditVideo\(item\)|canPreviewPart\(item\)/);
});

test('Editor card: step links, draft chip, approved warning, published lock, ?step= opens the step',{skip:!locateBrowser(),timeout:90000},async(t)=>{
  const db=freshDb('studio-editor-entry'),settings=settingsFor(db,{production:{voice:{provider:'sapi'}}});
  const item=createContentItem(db,{title:'Entry fixture',series:'ai-in-30',pillar:'tutorial'});
  const source=packageFromIdea(getIdea('token-basics'),settings);
  const scenes=['hook','context','explanation','takeaway','cta'].map((role,i)=>({...source.scenes[0],id:`p${i+1}`,role,narration:`Point ${i+1} shows a useful example.`,claimIds:[],delivery:undefined}));
  addVersion(db,item.id,{...source,scenes,claims:[],presenter:{mode:'none',assetId:null,focusY:0.4}},{createdBy:'test'});
  const router=createRouter();
  registerEditor(router,{db,getSettings:()=>settings});registerEditorResources(router,{db});
  // urls.video is non-null so the editor workspace can open (C2: shell() returns early for no-render).
  // Card tests (window.card / window.cardWith) pass their own urls arg and are unaffected.
  const detail=()=>({item:db.get('SELECT * FROM content_items WHERE id=?',item.id),version:currentVersion(db,item.id),versions:db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC',item.id),render:null,urls:{video:'/v.mp4'}});
  router.get('/api/fixture',(req,res)=>ok(res,{detail:detail(),settings}));
  router.get('/api/content/:id',(req,res)=>ok(res,detail()));
  router.get('/api/content/:id/jobs',(req,res)=>ok(res,[]));
  router.get('/api/content/:id/preview',(req,res)=>ok(res,{preview:null,job:null}));
  router.get('/api/content/:id/hooks',(req,res)=>ok(res,[]));
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      const match=router.match(req.method,url.pathname);
      if(match)return await match.handler(req,res,match.params,url);
      if(url.pathname==='/')return send(res,200,PAGE,{'content-type':'text/html; charset=utf-8'});
      if(url.pathname==='/fixture.js')return send(res,200,FIXTURE,{'content-type':'text/javascript; charset=utf-8'});
      const file=path.resolve(paths.public,`.${url.pathname}`);
      if(!file.startsWith(paths.public+path.sep))return send(res,404,'not found');
      return serveFile(req,res,file,paths.public);
    }catch(err){fail(res,err);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const browser=await launchBrowser({width:1440,height:1000});t.after(()=>browser.close());
  const cdp=browser.cdp;
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const evalJs=async(expression)=>{const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.text+': '+r.exceptionDetails.exception?.description);return r.result.value;};
  const wait=async(expression)=>{for(let i=0;i<100;i++){if(await evalJs(expression))return;await new Promise(r=>setTimeout(r,100));}throw new Error(`Browser condition timed out: ${expression}; ${await evalJs('document.body.innerText.slice(0,400)')}`);};
  await cdp.send('Page.enable',{},sessionId);
  await cdp.send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`},sessionId);
  await wait('window.fixtureReady');

  // 1. a rendered video: six chips, each opening its own step; the open button goes to the editor
  await evalJs(`window.card('rendered')`);
  const links=await evalJs(`[...document.querySelectorAll('.editor-entry a.ee-step')].map(a=>a.getAttribute('href'))`);
  const id=encodeURIComponent(item.id);
  assert.deepEqual(links,['cut','captions','hook','sounds','cover','export','effects'].map(s=>`#/editor/${id}?step=${s}`));
  assert.equal(await evalJs(`document.querySelector('.ee-open').getAttribute('href')`),`#/editor/${id}`);
  assert.equal(await evalJs(`document.querySelector('[data-ee-draft]').textContent`),'','no draft change yet, so no chip');

  // 1b. no full render yet (the real detail payload has urls.video = null): Open editor is a disabled button with the
  // reason and a [Render] fix, not a live link; the step chips are not links either.
  await evalJs(`window.cardWith('scripted',{video:null})`);
  assert.equal(await evalJs(`document.querySelector('.ee-open').tagName`),'BUTTON');
  assert.equal(await evalJs(`document.querySelector('.ee-open').getAttribute('aria-disabled')`),'true');
  assert.equal(await evalJs(`document.querySelector('.ee-open').hasAttribute('href')`),false);
  assert.match(await evalJs(`document.querySelector('#ee-norender').textContent`),/Render the full video first/);
  assert.equal(await evalJs(`document.querySelectorAll('#ee-norender [data-next="render"]').length`),1);
  assert.equal(await evalJs(`document.querySelectorAll('.editor-entry a.ee-step').length`),0);

  // 2. a saved but un-applied draft shows on the card
  commandEditorDraft(db,item.id,getEditorDraft(db,item.id).rev,{type:'captions.set',style:'kinetic'});
  await evalJs(`window.card('rendered')`);
  await wait(`document.querySelector('[data-ee-draft]')?.classList.contains('pending')`);
  assert.match(await evalJs(`document.querySelector('[data-ee-draft]').textContent`),/Apply to render/);
  // polling redraws (every 5 s while a job runs) reuse the last read: the chip stays, no new request
  const calls=await evalJs('window.editorCalls');
  await evalJs(`window.card('rendered',false)`);await evalJs(`window.card('rendered',false)`);
  assert.equal(await evalJs('window.editorCalls'),calls);
  assert.match(await evalJs(`document.querySelector('[data-ee-draft]').textContent`),/Apply to render/);

  // 3. approved: still editable, with the approval warning
  await evalJs(`window.card('approved')`);
  assert.equal(await evalJs(`document.querySelectorAll('.editor-entry a.ee-step').length`),7);
  assert.match(await evalJs(`document.querySelector('.ee-guard').textContent`),/removes approval/);

  // 4. published: the card says why, and nothing links into the editor
  await evalJs(`window.card('published')`);
  assert.equal(await evalJs(`document.querySelectorAll('.editor-entry a').length`),0);
  assert.equal(await evalJs(`document.querySelectorAll('.editor-entry [aria-disabled="true"]').length`),7);
  assert.match(await evalJs(`document.querySelector('.editor-entry .help').textContent`),/This video is published/);

  // 5. the chip's ?step= opens that step in the real editor route
  await evalJs(`window.openEditor('cover')`);
  await wait(`document.querySelector('.ew')?.dataset.ewStep==='cover'`);
  assert.equal(await evalJs(`document.querySelector('#ew-tab-cover').getAttribute('aria-selected')`),'true');

  // 6. phone width: the chips wrap into two columns and nothing scrolls sideways
  await evalJs(`window.card('rendered')`);
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  await wait(`getComputedStyle(document.querySelector('.ee-steps')).gridTemplateColumns.split(' ').length===2`);
  assert.equal(await evalJs(`document.documentElement.scrollWidth<=window.innerWidth`),true);
});
