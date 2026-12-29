'use client';

import Link from 'next/link';
import {ArrowLeft,Box,ChevronRight,ArrowUpRight} from 'lucide-react';
import {useLayoutEffect,useRef,useState} from 'react';
import type {destinations,Destination,Group} from './navigation';
import s from './shell.module.css';

type Model=Pick<ReturnType<typeof destinations>,'start'|'sections'|'current'|'branch'|'switcher'|'seatingDemo'>;
export function Sidebar({model,close,documentLinks}:{model:Model;close:()=>void;documentLinks:boolean}){
  const {start,sections,switcher,current,branch}=model;
  const [choice,setChoice]=useState<string|null>(null);
  const active=choice??branch?.label;
  const group=sections.flatMap(section=>section.links).find((link):link is Group=>'items' in link&&link.label===active);
  const nav=useRef<HTMLElement>(null);
  const focus=useRef('');
  function move(next?:Group){
    focus.current=next?'[data-return]':'[data-group="'+group?.label+'"]';
    setChoice(next?.label??'');
  }
  useLayoutEffect(()=>{
    if(!focus.current)return;
    nav.current?.querySelector<HTMLButtonElement>(focus.current)?.focus();
    focus.current='';
  },[choice]);
  function link(d:Destination){
    const content=d===start?<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M2 10.5 11 3a1.6 1.6 0 0 1 2 0l3.5 2.9V3.6h3V8.4l2.5 2.1a1 1 0 0 1-.64 1.77H20V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-7.73H2.64A1 1 0 0 1 2 10.5Z"/>
    </svg>:<><d.icon size={16} aria-hidden/><span>{d.label}</span></>;
    const home=d===start?{'aria-label':d.label,'data-tip':d.label,className:s.home}:undefined;
    const attrs={href:d.href,...home,'aria-current':d.href===current?'page' as const:undefined,
      onClick:()=>{if(home)setChoice(null);close()}};
    // Keep camera policy on the correct document. Native fragments also restore
    // settings sections on back/forward without losing edits on the same page.
    if(model.seatingDemo&&d.href==='/book')return <span key={d.href} className={s.demo}>
      <Link prefetch={false} {...attrs}>{content}</Link>
      <a href="/book/seating" target="_blank" rel="noopener noreferrer" onClick={close} aria-label="3D seating (opens separately)">
        <Box aria-hidden/><span>3D seating</span><ArrowUpRight aria-hidden/>
      </a>
    </span>;
    return documentLinks||d.href==='/arrivals'||d.href.startsWith('/settings#')||d.href==='/settings'
      ?<a key={d.href} {...attrs} href={d.href==='/settings'?'/settings#windows':d.href}>{content}</a>
      :<Link key={d.href} prefetch={false} {...attrs}>{content}</Link>;
  }
  return <nav ref={nav} aria-label="Main" className={s.tree} onKeyDown={event=>{
    if(group&&(event.key==='ArrowLeft'||event.key==='Escape')){
      event.preventDefault();move();
    }
  }}>
    <div className={s.railTop}>{start&&link(start)}</div>
    <div className={s.pages} key={group?.label??'root'} data-level={choice===null?'initial':group?'child':'root'}>
      {group?<><button type="button" className={s.back} data-return onClick={()=>move()}>
        <ArrowLeft aria-hidden/>All workspaces</button>
        <section aria-label={group.label}><h2>{group.label}</h2>{group.items.map(link)}</section></>:
        sections.map(({label,links})=><section key={label} aria-label={label||undefined}>
          {label&&<h2>{label}</h2>}
          {links.map(d=>'items' in d?<button type="button" key={d.label} data-group={d.label}
            data-active={branch===d} onClick={()=>move(d)} onKeyDown={event=>{
              if(event.key==='ArrowRight'){event.preventDefault();move(d)}
            }}><d.icon aria-hidden/><span>{d.label}</span><ChevronRight aria-hidden/></button>:link(d))}
        </section>)}
    </div>
    {switcher&&<div className={s.switcher}>{link(switcher)}</div>}
  </nav>;
}
