import { readFileSync } from 'node:fs';
import { createRouter, send, ok, readJson, SECURITY_HEADERS } from '../web/http.js';
import { contentDetail } from '../content/store.js';
import { getSettings } from '../core/settings.js';
import { invalid } from '../core/errors.js';
import { getEditorDraft, commandEditorDraft, undoEditorDraft, redoEditorDraft, resetEditorDraft } from '../content/edit-drafts.js';
import { forScreen } from '../content/caption-anchor-context.js';
import { registerLooksMake } from '../web/api-looks-make.js';

export function hybridUi({db, samples, previews}) {
  const shell = readFileSync(new URL('../../public/v5/index.html', import.meta.url),'utf8')
    .replace('/v5/app.js','/v5/hybrid.js')
    .replace('</head>','<link rel="stylesheet" href="/v5/css/hybrid.css"></head>')
    .replace('<header class="top"', '<div id="connection"></div><header class="top"');
  const router = createRouter();
  const settings = getSettings(db);
  const base = '/api/content/:id';
  const get = (route, read) => router.get('/api/'+route, (_,res,p) => ok(res,read(p)));
  get('content/:id', ({id}) => contentDetail(db,id));
  get('content/:id/takes', () => ({ takes:[], total:0, jobs:{}, plan:null }));
  get('content/:id/editor', ({id}) => ({...forScreen(db,id,getEditorDraft(db,id)),takes:[]}));
  get('content/:id/preview', ({id}) => previews.status(id));
  router.post(base+'/preview',async(req,res,{id}) => {
    const body = await readJson(req,512);
    ok(res,previews.queue(id,body?.revision),202);
  });
  for (const [action, apply] of Object.entries({ command:commandEditorDraft, undo:undoEditorDraft, redo:redoEditorDraft, reset:resetEditorDraft })) {
    router.post(base+'/editor/'+action, async(req,res,{id}) => {
      const {rev,command} = await readJson(req,2048) ?? {};
      if (action==='command' && (!['captions.set','caption.place','caption.position','style.set','sfx.set','mix.set'].includes(command?.type)
        || 'cues' in command || 'lines' in command)) throw invalid('This edit needs the laptop app.');
      ok(res,forScreen(db,id,apply(db,id,rev,command)));
    });
  }
  // These lists really are empty in the isolated trial. No account, disk, scheduler or live statistics are queried.
  for(const name of ['accounts','jobs','comments','image-posts','posts','assets','calendar','topics','research/runs','ideas/drafts'])
    get(name,()=>[]);
  get('settings',()=>({settings:{production:{captions:settings.production.captions},publishing:{platforms:[]}},ops:{}}));
  get('overview',()=>({}));
  get('analytics/summary',()=>({posts:[],byTopic:[],byOpening:[]}));
  const make = createRouter();
  registerLooksMake(make,{db,getSettings:()=>settings},{deps:{
    engineMissing:()=>null, risoPack:()=>null, hasBrowser:()=>false, kaggleOver:()=>null, signals:{clipsToken:false,shotAdapters:[]},
  }});
  const makeRoutes = new Set(['GET '+base+'/make','GET '+base+'/looks/estimates','POST '+base+'/looks/mix']);
  return {
    page(res,csrf) {
      send(res,200,shell.replace('__CSRF_TOKEN__',csrf),{
        'Content-Type':'text/html; charset=utf-8',
        'Content-Security-Policy':SECURITY_HEADERS['Content-Security-Policy'].replace(' https://images.pexels.com',''),
      });
    },
    asset(p) { return /^\/js\/(?:lib|strings|upload|plain-errors|closed-ai|picks|publish-spacing|series-promise|editor-suggest-model|editor-diff-lines|can-do)\.js$/.test(p) ||
      /^\/(?:v5|v2)\/(?:[\w-]+\/)*[\w.-]+\.(?:js|css|woff2)$/.test(p); },
    match(method,path) {
      let route = router.match(method,path);
      if (!route) {
        route = make.match(method,path);
        if (!route || !makeRoutes.has(method+' '+route.pattern)) return null;
      }
      return route.params.id && !samples.has(route.params.id) ? null : route;
    },
  };
}
