'use client';

import {useState} from 'react';
import {ChevronDown} from 'lucide-react';
import Link from 'next/link';
import {usePathname} from 'next/navigation';

type Tab={href:string;label:string;active?:boolean;ariaLabel?:string};
export function SectionNav({label,items}:{label:string;items:Tab[]}){
  const path=usePathname(),[open,setOpen]=useState(false);
  const current=items.find(item=>item.active??path===item.href);
  return <nav aria-label={label} className="section-nav" data-open={open}
    onKeyDown={e=>{if(e.key==='Escape'&&open){setOpen(false);e.currentTarget.querySelector('button')?.focus()}}}>
    {items.length>3&&<button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <span>{label}</span>{current&&current.label!==label&&<b>{current.label}</b>}<ChevronDown size={16} aria-hidden/>
    </button>}
    {items.map(item=><Link key={item.href} prefetch={false} href={item.href} onClick={()=>setOpen(false)}
      aria-label={item.ariaLabel} aria-current={current===item?'page':undefined}>{item.label}</Link>)}
  </nav>
}
