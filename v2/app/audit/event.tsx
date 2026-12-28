'use client';

import {useState,type ReactNode} from 'react';
import {ChevronRight} from 'lucide-react';
import {Editor} from '../settings/editor';
import c from './events.module.css';

export function EventDetails({label,id,children}:{label:string;id:number;children:ReactNode}){
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className={c.inspect} aria-haspopup="dialog" aria-label={label+' · #'+id}
      onClick={()=>setOpen(true)}>
      <ChevronRight size={14} aria-hidden/>{label}
    </button>
    {open&&<Editor title={label} busy={false} onDismiss={()=>setOpen(false)} compact>
      <div className={c.detail}>{children}</div>
    </Editor>}
  </>;
}
