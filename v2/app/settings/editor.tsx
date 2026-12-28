'use client';

import {useState,useLayoutEffect,useRef,type ReactNode} from 'react';
import {X} from 'lucide-react';
import c from './settings.module.css';

export function Editor({title,children,busy,onDismiss,compact}:{
  compact?:boolean;title:string;children:ReactNode;busy:boolean;onDismiss:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  function dismiss(){
    if(!busy&&!dialog.current?.querySelector('[aria-busy=true]'))onDismiss();
  }
  useLayoutEffect(()=>{
    const panel=dialog.current!;
    const opener=document.activeElement;
    panel.showModal();
    return ()=>{
      panel.close();
      if(opener instanceof HTMLElement&&opener.isConnected)opener.focus({preventScroll:true});
    };
  },[]);
  return <dialog ref={dialog} className={c.editor} data-compact={compact} aria-label={title}
    onCancel={event=>{event.preventDefault();dismiss()}}>
    <div className={c.heading}>
      <h2>{title}</h2>
      <button type="button" className="icon" aria-label="Close editor" disabled={busy} onClick={dismiss}>
        <X size={19} aria-hidden/>
      </button>
    </div>
    {children}
  </dialog>;
}

/** Launch a contextual task from the toolbar without nesting another form. */
export function EditorAction({title,children,busy=false,icon,compact=false,reset}:{
  title:string;children:ReactNode;busy?:boolean;icon?:ReactNode;compact?:boolean;reset?:()=>void
}){
  const [open,setOpen]=useState(false);
  return <>
    <button className="secondary" type="button" aria-haspopup="dialog" aria-expanded={open}
      onClick={()=>setOpen(true)}>{icon}{title}</button>
    {open&&<Editor title={title} compact={compact} busy={busy} onDismiss={()=>{setOpen(false);reset?.()}}>
      <div className={c.task}>{children}</div>
    </Editor>}
  </>;
}
