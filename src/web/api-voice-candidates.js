import {ok,readJson} from './http.js';
import {invalid} from '../core/errors.js';
import {listVoiceCandidates,selectVoiceCandidates} from '../content/voice-candidates.js';

export function registerVoiceCandidates(router,{db}) {
  router.get('/api/content/:id/voice-candidates',(req,res,{id})=>ok(res,listVoiceCandidates(db,id)));
  router.post('/api/content/:id/voice-candidates/select',async(req,res,{id})=>{
    const body=await readJson(req,32768);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['versionId','selections'].includes(key))||typeof body.versionId!=='string'||body.versionId.length>60)throw invalid('Choose candidates for the version you opened');
    ok(res,await selectVoiceCandidates({db,contentId:id,...body}));
  });
}
