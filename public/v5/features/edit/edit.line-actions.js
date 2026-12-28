// The sentence tools run in the editor's existing mutation queue. The audition has its own cancellation signal and player.
import { createAudition, loadAudition, lineActionsView } from './line-actions.js';

export function createLineActions({getState,select,request,save,queue,stopMain,signal,root}) {
  let lineId='', candidates=[], suggestions=[], offeredRev=null, message='', busy=false;
  let audition=null, pending=null, element=null, wanted=null; // wanted: the tool that had the focus when a press switched the tools off
  const lines=()=> (getState()?.pkg?.takePlan?.lines ?? []).filter(l=>l.status==='kept');
  const close=()=>{
    pending?.abort();pending=null;audition?.cancel();
    const pane=select('#e-audition');
    if(pane)pane.hidden=true;
  };
  signal.addEventListener('abort',close,{once:true});
  // `play` does not bubble: the section preview is redrawn often, so the page root listens for it in the capture phase.
  root?.addEventListener('play',ev=>{if(ev.target?.id==='e-winvideo')close();},{capture:true,signal});
  function draw(){
    const slot=select('#e-line-actions'),state=getState();
    if(!slot||!state)return;
    if(!lines().some(l=>l.id===lineId)){lineId=lines()[0]?.id??'';candidates=[];suggestions=[];}
    if(offeredRev!==null&&offeredRev!==state.draft.rev){candidates=[];suggestions=[];offeredRev=null;close();}
    const entries=state.draft.history.filter(h=>h.applied);
    const history=entries.filter(h=>h.kind==='line-cut'&&h.summary?.id&&!entries.some(l=>l.kind==='line-cut-undo'&&l.summary?.id===h.summary.id)).map(h=>h.summary);
    const active=document.activeElement, had=slot.contains(active)?active?.dataset:null; // the tool that has the focus keeps it when the row is drawn again
    const hadKey=had?.lineAction?`[data-line-action="${had.lineAction}"]${had.choice?`[data-choice="${had.choice}"]`:''}`:null;
    if(hadKey)wanted=hadKey;
    const keep=hadKey??(active===slot?wanted:null); // the container holds the focus while the tools are off: the tool gets it back when they are on
    if(!keep)wanted=null;
    slot.innerHTML=state.recording&&lineId?String(lineActionsView({lines:lines(),lineId,candidates,suggestions,history,busy,locked:state.draft.stale,message,open:select('#e-audition')?.hidden===false})):'';
    if(keep){
      // a switched-off tool cannot take focus: the first tool that is on, else the container itself (never the page)
      slot.setAttribute('tabindex','-1');
      (slot.querySelector(`${keep}:not([disabled])`)??slot.querySelector('[data-line-action]:not([disabled])')??slot).focus({preventScroll:true});
    }
  }
  function cancelOffers(){close();candidates=[];suggestions=[];offeredRev=null;message='';draw();}
  function focusLine(id){
    if(!id||id===lineId)return;
    close();lineId=id;candidates=[];suggestions=[];message='';draw();
  }
  async function play(choice) {
    const video=select('#e-audition-video'),pane=select('#e-audition');
    if(!video||!pane)return false;
    const take=(getState().raw.takes?.takes??[]).find(t=>t.id===choice.takeId);
    if(!take)throw Error('This take is missing.');
    close();stopMain();select('#e-winvideo')?.pause();
    if(video!==element){
      element=video;audition=createAudition(video);
      video.addEventListener('timeupdate',()=>audition?.tick(),{signal});
      video.addEventListener('ended',()=>audition?.tick(),{signal});
      video.addEventListener('error',()=>{close();message='This take could not be played.';draw();},{signal});
    }
    const controller=new AbortController();pending=controller;
    pane.hidden=false;
    try {
      await loadAudition(video,take.url,controller.signal);
      if(controller.signal.aborted)return false;
      let ended;
      const finished=new Promise(resolve=>{ended=resolve;});
      await audition.play(choice,ended);
      if(controller.signal.aborted && pending===null)audition.cancel();
      return await finished;
    }catch(error){if(!controller.signal.aborted){close();throw error;}return false;}
  }
  // Take 1, then take 2 once take 1 has ended. A cancel, a close or an error ends the chain before take 2 starts.
  async function playBoth(pair) {
    for(const choice of pair){if(!await play(choice))return;}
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
    if(action==='playBoth'){
      if(busy||getState().draft.stale||offeredRev!==getState().draft.rev||candidates.length!==2)return true;
      playBoth([...candidates]).catch(e=>{message=e.message;draw();});
      return true;
    }
    if(busy||getState().draft.stale)return true;
    const rev=getState().draft.rev, selected=lineId;
    const body=action==='undo'?{rev,actionId:dataset.choice}:{rev,lineId:selected,...(['apply','lock'].includes(action)?{actionId:dataset.choice}:{})};
    const offer=[...candidates,...suggestions].find(p=>p.id===dataset.choice);
    busy=true;message='';draw();
    queue(async(sends)=>{
      try{
        if(signal.aborted||getState().draft.rev!==rev){message='The edit changed. Open the sentence again.';return;}
        // what this press changes, for the red line if it is refused (lost.model.js)
        sends?.(action==='lock'?{type:'line.take',lineId:selected,takeId:offer?.takeId,firstWord:offer?.firstWord,lastWord:offer?.lastWord}:offer?.command??{type:`line.${action}`,id:dataset.choice});
        const result=await request(action,body);
        if(signal.aborted)return;
        if(getState().draft.rev!==rev){message='The edit changed. Open the sentence again.';return;}
        if(['compare','suggest'].includes(action)&&lineId!==selected)return;
        if(action==='compare'){
          candidates=result.candidates;suggestions=[];offeredRev=rev;
          message=(candidates.length===2?'Listen to both takes at their original speed and volume.':'Two complete measured takes are not available.')+
            (result.tooLong?` ${result.tooLong===1?'One take is':`${result.tooLong} takes are`} too long to compare.`:'');
        }else if(action==='suggest'){
          suggestions=result;candidates=[];offeredRev=rev;
          message=suggestions.length?'Choose which cuts to accept.':'No safe cut suggestions for this sentence.';
        }else{
          close();candidates=[];suggestions=[];offeredRev=null;save(result);
          message='Saved in your draft.';
        }
      }catch(error){
        message=error.message;
        const refused=['apply','lock'].includes(action)&&error?.status!==409; // his Accept or Use this take was refused: the offers stay, so he can press the same one again
        if(!refused){
          candidates=[];suggestions=[];offeredRev=null;close();
          if(error?.status===409)message='The offers are out of date. Press Suggest cuts or Compare takes again.';
        }
        throw error;
      }
      finally{busy=false;draw();}
    },{readOnly:['compare','suggest'].includes(action),retry:false}); // a change made for one revision: sent again later it would say saved and send nothing
    return true;
  }
  return {draw,click,focusLine,close};
}
