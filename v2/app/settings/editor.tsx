'use client';

import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {X} from 'lucide-react';
import c from './settings.module.css';

export function Editor({title,children,busy,onDismiss,compact}:{
  compact?:boolean;title:string;children:ReactNode;busy:boolean;onDismiss:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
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
