'use client';
import {useId,useState,type ReactNode} from 'react';
import {ChevronDown,SlidersHorizontal} from 'lucide-react';

export function FilterPanel({children,label='Search & filters',summary}:{
  children:ReactNode;label?:string;summary?:string
}){
  const [open,setOpen]=useState(false);
  const id=useId();
  return <div className="filter-panel">
    <button type="button" className="secondary" aria-controls={id} aria-label={label} aria-describedby={summary?id+'-summary':undefined} aria-expanded={open} onClick={()=>setOpen(!open)}>
      <SlidersHorizontal size={16} aria-hidden/><span>{label}{summary&&<small id={id+'-summary'}>{summary}</small>}</span><ChevronDown size={16} aria-hidden/>
    </button>
    <div id={id}>{children}</div>
  </div>;
}
