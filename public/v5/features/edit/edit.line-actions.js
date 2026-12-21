// The sentence tools run in the editor's existing mutation queue. The audition has its own cancellation signal and player.
import { createAudition, loadAudition, lineActionsView } from './line-actions.js';

export function createLineActions({getState,select,request,save,queue,stopMain,signal}) {
  let lineId='', candidates=[], suggestions=[], offeredRev=null, message='', busy=false;
  let audition=null, pending=null, element=null;
  const lines=()=> (getState()?.pkg?.takePlan?.lines ?? []).filter(l=>l.status==='kept');
  const close=()=>{
    pending?.abort();pending=null;audition?.cancel();
    const pane=select('#e-audition');
    if(pane)pane.hidden=true;
  };
  signal.addEventListener('abort',close,{once:true});
  function draw(){
    const slot=select('#e-line-actions'),state=getState();
    if(!slot||!state)return;
    if(!lines().some(l=>l.id===lineId)){lineId=lines()[0]?.id??'';candidates=[];suggestions=[];}
    if(offeredRev!==null&&offeredRev!==state.draft.rev){candidates=[];suggestions=[];offeredRev=null;close();}
    const entries=state.draft.history.filter(h=>h.applied);
    const history=entries.filter(h=>h.kind==='line-cut'&&h.summary?.id&&!entries.some(l=>l.kind==='line-cut-undo'&&l.summary?.id===h.summary.id)).map(h=>h.summary);
    slot.innerHTML=state.recording&&lineId?String(lineActionsView({lines:lines(),lineId,candidates,suggestions,history,busy,locked:state.draft.stale,message})):'';
  }
  function cancelOffers(){close();candidates=[];suggestions=[];offeredRev=null;message='';draw();}
  function focusLine(id){
    if(!id||id===lineId)return;
    close();lineId=id;candidates=[];suggestions=[];message='';draw();
  }
  async function play(choice) {
    const video=select('#e-audition-video'),pane=select('#e-audition');
    if(!video||!pane)return;
    const take=(getState().raw.takes?.takes??[]).find(t=>t.id===choice.takeId);
    if(!take)throw Error('This take is missing.');
    close();stopMain();
    if(video!==element){
      element=video;audition=createAudition(video);
      video.addEventListener('timeupdate',()=>audition?.tick(),{signal});
      video.addEventListener('error',()=>{close();message='This take could not be played.';draw();},{signal});
    }
    const controller=new AbortController();pending=controller;
    pane.hidden=false;
    try {
      await loadAudition(video,take.url,controller.signal);
      if(controller.signal.aborted)return;
      await audition.play(choice);
      if(controller.signal.aborted && pending===null)audition.cancel();
    }catch(error){if(!controller.signal.aborted){close();throw error;}}
  }
  function click(dataset) {
    const action=dataset.lineAction;
    if(!action)return false;
    if(action==='cancel'){cancelOffers();return true;}
    if(action==='decline'){suggestions=suggestions.filter(p=>p.id!==dataset.choice);draw();return true;}
    if(action==='play'){
      if(busy||getState().draft.stale||offeredRev!==getState().draft.rev)return true;
      const c=candidates.find(p=>p.id===dataset.choice);
      if(c)play(c).catch(e=>{message=e.message;draw();});
      return true;
    }
    if(busy||getState().draft.stale)return true;
    const rev=getState().draft.rev, selected=lineId;
    const body=action==='undo'?{rev,actionId:dataset.choice}:{rev,lineId:selected,...(['apply','lock'].includes(action)?{actionId:dataset.choice}:{})};
    busy=true;message='';draw();
    queue(async()=>{
      try{
        if(signal.aborted||getState().draft.rev!==rev){message='The edit changed. Open the sentence again.';return;}
        const result=await request(action,body);
        if(signal.aborted)return;
        if(getState().draft.rev!==rev){message='The edit changed. Open the sentence again.';return;}
        if(['compare','suggest'].includes(action)&&lineId!==selected)return;
        if(action==='compare'){
          candidates=result.candidates;suggestions=[];offeredRev=rev;
          message=candidates.length===2?'Listen to both takes at their original speed and volume.':'Two complete measured takes are not available.';
        }else if(action==='suggest'){
          suggestions=result;candidates=[];offeredRev=rev;
          message=suggestions.length?'Choose which cuts to accept.':'No safe cut suggestions for this sentence.';
        }else{
          close();candidates=[];suggestions=[];offeredRev=null;save(result);
          message='Saved in your draft.';
        }
      }catch(error){message=error.message;candidates=[];suggestions=[];close();throw error;}
      finally{busy=false;draw();}
    });
    return true;
  }
  return {draw,click,focusLine,close};
}
