'use client';

import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {ChevronRight,type LucideIcon} from 'lucide-react';
import {Editor} from './editor';
import c from './settings.module.css';

type Props={
  title:string;context?:string;icon:LucideIcon;enabled?:boolean;caption?:string;
  summary:ReactNode;children:ReactNode;busy:boolean;onDismiss?:()=>void;
};

export function SettingsModule({title,context,icon:Icon,enabled,caption,summary,children,busy,onDismiss}:Props){
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const id=useId();
  const label=context?title+' · '+context:title;
  function close(){
    setOpen(false);
    onDismiss?.();
  }
  useEffect(()=>{
    if(!open)return;
    const leave=()=>{if(!trigger.current?.getClientRects().length)setOpen(false)};
    window.addEventListener('hashchange',leave);
    return ()=>window.removeEventListener('hashchange',leave);
  },[open]);
  return <>
    <button ref={trigger} className={c.module} type="button" aria-haspopup="dialog"
      aria-label={label} aria-describedby={id+'-status '+id} aria-expanded={open} onClick={()=>setOpen(true)}>
      <span className={c.cap} id={id+'-status'}>
        <Icon size={16} aria-hidden/>
        {enabled!==undefined?<span data-enabled={enabled}>{enabled?'On':'Off'}</span>:caption&&<small>{caption}</small>}
      </span>
      <span className={c.name}>{title}{context&&<small>{context}</small>}</span>
      <span className={c.facts} id={id}>{summary}</span>
      <ChevronRight size={15} className={c.forward} aria-hidden/>
    </button>
    {open&&<Editor title={label} busy={busy} onDismiss={close} compact>
      <div className={c.body}>{children}</div>
    </Editor>}
  </>;
}
