'use client';

import {useEffect,useRef,type ReactNode} from 'react';
import {X} from 'lucide-react';
import c from './settings.module.css';

export function Editor({title,children,busy,onDismiss}:{
  title:string;children:ReactNode;busy:boolean;onDismiss:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const panel=dialog.current!;
    panel.showModal();
    return ()=>panel.close();
  },[]);
  return <dialog ref={dialog} className={c.editor} aria-label={title}
    onCancel={event=>{event.preventDefault();if(!busy)onDismiss()}}>
    <div className={c.heading}>
      <h2>{title}</h2>
      <button type="button" className="icon" aria-label="Close editor" disabled={busy} onClick={onDismiss}>
        <X size={19} aria-hidden/>
      </button>
    </div>
    {children}
  </dialog>;
}
