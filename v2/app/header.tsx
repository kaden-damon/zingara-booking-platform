'use client';

import Image from 'next/image';
import Link from 'next/link';
import {usePathname,useRouter} from 'next/navigation';
import {useRef,useState} from 'react';
import {ArrowUpRight, LogOut,Menu,MessageCircle, Moon,ShieldCheck,Sun,X} from 'lucide-react';
import type {Actor} from '../lib/common';
import s from './shell.module.css';

const navigation=[['/','Home'],['/calendar','Calendar'],['/bookings','Bookings'],['/complimentary','Complimentary'],['/enquiries','Enquiries'],['/quotes','Quotations'],['/customers','Customers'],['/floor','Floor Studio'],['/book','Guest booking'],['/reports','Reports'],['/payments/reconciliation','Reconciliation'],['/payments/accounts','Accounts'],['/communications','Communications'],['/operations','Platform Operations'],['/training','Academy'],['/issues','Staff issues'],['/arrivals','Arrivals']];
const areas=[...navigation,['/audit','Audit Trail'],['/arrivals/manifest','Arrivals'],['/security','Security'],['/payments','Payments'],['/settings','Settings'],['/verification','Verification'],['/scam-reports','Scam Reports'],['/report-a-scam','Report a Scam']];
const json=(path:string,body:unknown)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
export function Header({user,permitted}:{user:Actor;permitted:string[]}){
  const path=usePathname(),router=useRouter();
  const [menu,setMenu]=useState(false), [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [showFeedback,setShowFeedback]=useState(false);
  const [feedback,setFeedback]=useState(''),[sent,setSent]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null), key=useRef('');
  const area=areas.find(([href])=>href===path)?.[1]??'Home';
  const links=user.role==='owner'?navigation:[...areas.filter(([path])=>permitted.includes(path)),['/book','Guest booking'],['/book?mine=1','My bookings'],['/communications?mine=1','My messages']];
  function openFeedback(){
    setSent(false);setMenu(false);setError('');setShowFeedback(true);dialog.current?.showModal();
  }
  async function change(action:'theme'|'logout'|'feedback'){
    setError('');setBusy(true);
    const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    try{
      const response=action==='logout'?await json('/api/auth',{action}):
        await json('/api/profile',action==='theme'?{action,theme:next}:{action,area,id:key.current,message:feedback});
      if(!response.ok)throw Error();
      if(action==='logout'){location.replace('/login');return}
      if(action==='theme')document.documentElement.dataset.theme=next;
      if(action==='feedback'){setSent(true);setFeedback('');key.current=''}
      router.refresh();
    }catch{setError('Couldn’t save this change. Try again.')}
    finally{setBusy(false)}
  }
  return <header className={s.header} onKeyDown={e=>{if(e.key==='Escape')setMenu(false)}}>
    <div className={s.bar}>
      <Link href="/" className={s.logo} aria-label="Zingara home" onClick={()=>setMenu(false)}>
        <Image width={100} height={100} alt="Zingara" src="/brand/zingara-logo-landing.svg" priority/>
      </Link>
      <nav className={s.nav} data-open={menu} aria-label="Main" id="main-navigation">
        {links.map(([href,title])=>href==='/arrivals'||path==='/arrivals'?<a key={href} href={href} aria-current={path===href?'page':undefined}>{title}</a>:<Link prefetch={false} key={href} href={href} onClick={()=>setMenu(false)} aria-current={path===href?'page':undefined}>{title}{href==='/book'&&<ArrowUpRight size={14}/>}</Link>)}
      </nav>
      <div className={s.tools}>
        <button className="icon" title="Feedback" aria-label="Feedback" onClick={openFeedback}><MessageCircle size={18}/></button>
        <button className={'icon '+s.theme} title="Change theme" aria-label="Change theme" disabled={busy} onClick={()=>change('theme')}><Sun size={19}/><Moon size={18}/></button>
        <Link href="/security" prefetch={false} title="Account security" className="icon" aria-label="Account security"><ShieldCheck size={18}/></Link>
        <button className="icon" disabled={busy} onClick={()=>change('logout')} title={'Sign out · '+user.name} aria-label="Sign out"><LogOut size={18}/></button>
        <button className={'icon '+s.mobile} aria-label="Navigation" aria-controls="main-navigation" aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?<X size={20}/>:<Menu size={20}/>}</button>
      </div>
    </div>
    {error&&!showFeedback&&<div className={s.toast} role="alert">{error}</div>}
    <dialog ref={dialog} className={s.modal} aria-labelledby="feedback" onClose={()=>{setShowFeedback(false);setError('')}}>
      <div className={s.row}><h2 id="feedback">{sent?'Feedback received':'Share feedback'}</h2><button className="icon" aria-label="Close feedback" onClick={()=>dialog.current?.close()}><X size={18}/></button></div>
      {sent?<p>Thank you. Your note is saved for review.</p>:<form onSubmit={e=>{e.preventDefault();change('feedback')}}>
        <label>{area}<textarea className="field" value={feedback} maxLength={2000} required rows={6} disabled={busy} onChange={e=>{setFeedback(e.target.value);key.current=crypto.randomUUID()}} placeholder="What worked well or needs attention?"/></label>
        {error&&<p role="alert">{error}</p>}
        <button className="primary" disabled={busy||!feedback.trim()}>{busy?'Saving…':'Submit feedback'}</button>
      </form>}
    </dialog>
  </header>
}
