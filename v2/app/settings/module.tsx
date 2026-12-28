'use client';

import {useEffect,useId,useRef,useState,type Ref,type ReactNode} from 'react';
import {ChevronRight,type LucideIcon} from 'lucide-react';
import {Editor} from './editor';
import c from './settings.module.css';

type Props={
  title:string;fragment?:string;context?:string;icon?:LucideIcon;symbol?:ReactNode;initialOpen?:boolean;enabled?:boolean;caption?:string;
  summary:ReactNode;children:ReactNode;busy?:boolean;onDismiss?:()=>void;
};

type Trigger=Omit<Props,'children'|'busy'|'initialOpen'|'onDismiss'|'fragment'>&{onOpen:()=>void;expanded:boolean;trigger?:Ref<HTMLButtonElement>};
export function ModuleTrigger({title,context,icon:Icon,symbol,enabled,caption,summary,trigger,onOpen,expanded}:Trigger){
  const id=useId();
  const label=context?title+' · '+context:title;
  return <button ref={trigger} className={c.module} type="button" aria-haspopup="dialog"
      aria-label={label} aria-describedby={id+'-status '+id} aria-expanded={expanded} onClick={onOpen}>
      <span className={c.cap} id={id+'-status'}>
        {Icon?<Icon size={16} aria-hidden/>:symbol}
        {enabled!==undefined?<span data-enabled={enabled}>{enabled?'On':'Off'}</span>:caption&&<small>{caption}</small>}
      </span>
      <span className={c.name}>{title}{context&&<small>{context}</small>}</span>
      <span className={c.facts} id={id}>{summary}</span>
      <ChevronRight size={15} className={c.forward} aria-hidden/>
    </button>;
}

export function SettingsModule({title,fragment,context,icon:Icon,symbol,initialOpen=false,enabled,caption,summary,children,busy=false,onDismiss}:Props){
  const [open,setOpen]=useState(initialOpen);
  const trigger=useRef<HTMLButtonElement>(null);
  const label=context?title+' · '+context:title;
  function close(){
    setOpen(false);
    onDismiss?.();
  }
  useEffect(()=>{
    if(!fragment)return;
    const follow=()=>{if(location.hash==='#'+fragment) setOpen(true)};
    const frame=requestAnimationFrame(follow);
    window.addEventListener('hashchange',follow);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('hashchange',follow)};
  },[fragment]);
  useEffect(()=>{
    if(!open)return;
    const leave=()=>{if(!trigger.current?.getClientRects().length)setOpen(false)};
    window.addEventListener('hashchange',leave);
    return ()=>window.removeEventListener('hashchange',leave);
  },[open]);
  return <>
    <ModuleTrigger title={title} context={context} icon={Icon} symbol={symbol} enabled={enabled} caption={caption}
      summary={summary} trigger={trigger} expanded={open} onOpen={()=>setOpen(true)}/>
    {open&&<Editor title={label} busy={busy} onDismiss={close} compact>
      <div className={c.body}>{children}</div>
    </Editor>}
  </>;
}
