'use client';

import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Editor,EditorAction} from '../settings/editor';
import grid from '../settings/settings.module.css';
import s from '../desk.module.css';

type Holder={editor:string;id:string};
type Subject={id:number;revision:number};
const lost='Editing access changed. Reopen the show to continue.';

async function request(show:Subject,action:string,editor:string,id?:string){
  const response=await fetch('/api/calendar?editor',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({show:show.id,revision:show.revision,action,editor,id}),keepalive:action==='release'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||lost);
  return result;
}
export function ShowEditor({title,busy,icon,reset,show,children}:{
  title:string;busy:boolean;icon:ReactNode;reset:()=>void;show:Subject|null;children:(holder?:Holder)=>ReactNode
}){
  const [open,setOpen]=useState(false);
  const [holder,setHolder]=useState<Holder>();
  const [blocked,setBlocked]=useState<Holder>();
  const [waiting,setWaiting]=useState(false);
  const [error,warn]=useState('');
  const current=useRef<string>('');
  const id=show?.id,revision=show?.revision;

  useEffect(()=>{
    if(id===undefined||revision===undefined||!holder)return;
    const source={id,revision};
    const {editor,id:lease}=holder;
    let checking=false;
    const timer=window.setInterval(async()=>{
      if(checking)return;
      checking=true;
      try{await request(source,'heartbeat',editor,lease)}
      catch{if(current.current===editor){warn(lost);setHolder(undefined)}}
      finally{checking=false}
    },60000);
    return ()=>{
      clearInterval(timer);
      void request(source,'release',editor,lease).catch(()=>{});
    };
  },[holder,id,revision]);
  async function launch(prior?:Holder){
    if(!show||waiting)return;
    const editor=prior?.editor??crypto.randomUUID();
    current.current=editor;
    setWaiting(true);setOpen(true);warn('');
    try{
      const result=await request(show,prior?'takeover':'acquire',editor,prior?.id);
      if(result.status==='acquired'){setHolder({editor,id:result.id});setBlocked(undefined)}
      else if(result.status==='blocked')setBlocked({editor,id:result.id});
      else warn(lost);
    }catch(error){warn(error instanceof Error?error.message:lost);setBlocked(undefined)}
    finally{setWaiting(false)}
  }
  if(!show)return <EditorAction title={title} busy={busy} reset={reset} icon={icon}>{children()}</EditorAction>;
  return <>
    <button type="button" className="secondary" aria-haspopup="dialog" aria-expanded={open}
      onClick={()=>launch()}>{icon}{title}</button>
    {open&&<Editor title={title} busy={busy||waiting} onDismiss={()=>{
      current.current='';setOpen(false);setHolder(undefined);setBlocked(undefined);warn('');reset();
    }}>
      <div className={grid.task}>
        {waiting?<p role="status">Checking editing access…</p>:error?<p role="alert">{error}</p>:blocked?<div className={s.form}>
          <p>Another editor has this show open. Taking over prevents them saving unsaved changes.</p>
          <div><button type="button" className="secondary" onClick={()=>launch(blocked)}>Take over editing</button></div>
        </div>:holder?children(holder):null}
      </div>
    </Editor>}
  </>;
}
