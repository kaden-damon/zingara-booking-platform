'use client';

import {useEffect,useRef,useState} from 'react';
import {tentChannel,tentReply,tentContext} from '../../lib/tent';
import type {Performance,Zone} from '../../lib/common';
import s from './book.module.css';

export function Tent({show,guests,selected,finish}:{
  show:Performance;guests:number;selected:Zone|'';finish:(zone?:Zone)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const viewer=useRef<HTMLIFrameElement>(null);
  const [state,setState]=useState<'loading'|'open'|'failed'>('loading');
  const onFinish=useRef(finish);
  useEffect(()=>{onFinish.current=finish;},[finish]);
  useEffect(()=>{
    function back(){if(!history.state?.tent)onFinish.current();}
    window.addEventListener('popstate',back);
    return ()=>window.removeEventListener('popstate',back);
  },[]);
  useEffect(()=>{
    const modal=dialog.current!,frame=viewer.current!;
    const session=crypto.randomUUID();
    const context=tentContext(show,guests,selected);
    let active=true,connected=false;
    const timeout=setTimeout(failed,15000);
    function failed(){
      if(!active)return;
      active=false;
      clearTimeout(timeout);
      setState('failed');
    }
    function receive(event:MessageEvent){
      if(!active||event.source!==frame.contentWindow||event.origin!==location.origin)return;
      const value=event.data;
      if(!connected&&value?.channel===tentChannel&&value.type==='ready'){
        connected=true;
        frame.contentWindow?.postMessage({channel:tentChannel,type:'context',session,context},location.origin);
        return;
      }
      if(!connected)return;
      const reply=tentReply(value,session,context);
      if(!reply)return;
      if(reply.type==='error')return failed();
      clearTimeout(timeout);
      if(reply.type==='presented'){
        setState('open');
        frame.focus();
        return;
      }
      active=false;
      onFinish.current('zone' in reply?reply.zone:undefined);
    }
    modal.showModal();
    window.addEventListener('message',receive);
    // Attach the listener before loading even a cached viewer.
    frame.src='/tent/index.html';
    return ()=>{
      active=false;
      clearTimeout(timeout);
      window.removeEventListener('message',receive);
      modal.close();
    };
  },[show,guests,selected]);
  return <dialog className={s.tent} ref={dialog} aria-label="Enter the Tent" onCancel={e=>{e.preventDefault();finish();}}>
    {state!=='failed'&&<iframe ref={viewer} title="Enter the Tent" allowFullScreen referrerPolicy="no-referrer"/>}
    {state!=='open'&&<div role="status">
      <p>{state==='failed'?'The tent could not open. Your seating choices are still here.':'Entering the tent…'}</p>
      <button type="button" className="secondary" onClick={()=>finish()}>Back to seats</button>
    </div>}
  </dialog>;
}
