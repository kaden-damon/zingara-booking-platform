'use client';

import Image from 'next/image';
import Link from 'next/link';
import {usePathname,useRouter,useSearchParams} from 'next/navigation';
import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Bell,ChevronRight,Settings,CornerDownLeft,LogOut,Menu,MessageCircle,Moon,Search,Sun,X} from 'lucide-react';
import type {Actor} from '../lib/common';
import {destinations,supportLinks,supportSection,type MenuAccess} from './navigation';
import {Sidebar} from './sidebar';
import {Notifications} from './notifications';
import s from './shell.module.css';

const json=(path:string,body:unknown)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
type Panel='commands'|'notifications'|'menu'|'account'|'feedback';
const headings={commands:'Quick search',notifications:'Notifications',menu:'Navigation',account:'My account',feedback:'Share feedback'};
function subscribe(listener:()=>void){
  window.addEventListener('hashchange',listener);
  window.addEventListener('popstate',listener);
  return ()=>{window.removeEventListener('hashchange',listener);window.removeEventListener('popstate',listener)};
}
function WorkspaceBrand({guest,href}:{guest:boolean;href:string}){
  return <a href={href} className={s.logo} aria-label={guest?'Zingara Guest':'Zingara Admin'}>
    <Image width={20} height={20} alt="Zingara" src="/brand/HeaderZ.png" unoptimized loading="eager"/>
    <span>{guest?'Guest':'Admin'}</span>
  </a>;
}

// Signed-out visitors share the Guest rail and drawer without an account,
// identity, notifications, or a staff command model.
export function SupportHeader(){
  const current=usePathname();
  const active=supportLinks.find(link=>link.href===current);
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  if(!active)return null;
  const close=()=>dialog.current?.close();
  const logo=<WorkspaceBrand guest href="/contact"/>;
  const navigation=<Sidebar model={{start:null,sections:[supportSection],switcher:null,current,branch:undefined,seatingDemo:false}}
    close={close} documentLinks/>;
  return <>
    <a className="skip" href="#content">Skip to content</a>
    <header className={s.header} data-guest="true" data-width="guest">
      <div className={s.rail}>{logo}{navigation}</div>
      <div className={s.bar}>
        <button className={'icon '+s.mobile} aria-label="Navigation" aria-expanded={open} onClick={()=>{dialog.current?.showModal();setOpen(true)}}><Menu size={18}/></button>
        <div className={s.brand}>{logo}</div>
        <div className={s.crumbs}><span>Support</span><ChevronRight aria-hidden/><b>{active.label}</b></div>
        <div className={s.tools}><a className="secondary" href="/login">Sign in</a></div>
      </div>
      <dialog ref={dialog} className={s.mobileDrawer} aria-label="Navigation" onClose={()=>setOpen(false)}
        onClick={e=>{if(e.target===dialog.current&&e.clientX>e.currentTarget.getBoundingClientRect().right)close()}}>
        <div className={s.row}><button className="icon" aria-label="Close menu" onClick={close}><X size={19}/></button></div>
        {logo}{navigation}
      </dialog>
    </header>
  </>;
}

type HeaderProps={user:Actor;access:MenuAccess};
export function Header(props:HeaderProps){
  const path=usePathname();
  return path==='/login'||path==='/terms'?null:<WorkspaceHeader {...props} path={path}/>;
}
function WorkspaceHeader({user,access,path}:HeaderProps&{path:string}){
  const router=useRouter(),params=useSearchParams();
  const hash=useSyncExternalStore(subscribe,()=>location.hash,()=>'');
  const model=destinations(user,access,path,params,hash);
  const {account,guest,current,entries,area,home,parent,title,settingsHref}=model;
  const {permitted}=access;
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [panel,setPanel]=useState<Panel|null>(null),[query,setQuery]=useState(''),[index,setIndex]=useState(0);
  const [feedback,setFeedback]=useState(''),[sent,setSent]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),key=useRef('');
  const documentLinks=path==='/arrivals';
  const term=query.trim(),results=entries.filter(d=>(d.label+' '+d.area+' '+(d.group??'')+' '+(d.keywords??'')).toLowerCase().includes(term.toLowerCase()));
  if(term){
    const search=(href:string,label:string,area:string)=>results.push({href,label,icon:Search,area});
    const value=encodeURIComponent(term);
    if(!guest&&permitted.includes('/bookings'))search('/bookings?q='+value,'Search bookings for “'+term+'”','Bookings');
    if(!guest&&permitted.includes('/customers'))search('/customers?search='+value,'Search customers for “'+term+'”','Customers');
    search('/communications?mine=1&search='+value,'Search my messages for “'+term+'”','Communications');
  }
  const open=useCallback((next:Panel)=>{
    setSent(false);setError('');setQuery('');setIndex(0);setPanel(next);
  },[]);
  function close(){
    dialog.current?.close();
    setPanel(null);setError('');
  }
  useEffect(()=>{
    const node=dialog.current;
    if(!node||!panel)return;
    if(!node.open)node.showModal();
    node.scrollTop=0;
    node.querySelector<HTMLElement>(panel==='commands'?'input':panel==='feedback'?'textarea':'button')?.focus();
  },[panel]);
  useEffect(()=>{
    const shortcut=(e:KeyboardEvent)=>{
      if(!(e.metaKey||e.ctrlKey)||e.key.toLowerCase()!=='k'||e.altKey||e.isComposing)return;
      if(document.querySelector('dialog[open]'))return;
      e.preventDefault();open('commands');
    };
    document.addEventListener('keydown',shortcut);
    return ()=>document.removeEventListener('keydown',shortcut);
  },[open]);
  async function change(action:'theme'|'logout'|'feedback'){
    setError('');setBusy(true);
    const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    try{
      const response=action==='logout'?await json('/api/auth',{action}):
        await json('/api/profile',action==='theme'?{action,theme:next}:{action,area,id:key.current,message:feedback});
      if(!response.ok)throw Error();
      if(action==='logout'){location.replace('/login');return}
      if(action==='theme')document.documentElement.setAttribute('data-theme',next);
      if(action==='feedback'){setSent(true);setFeedback('');key.current=''}
      router.refresh();
    }catch{setError('Couldn’t save this change. Try again.')}
    finally{setBusy(false)}
  }
  function go(href:string){
    close();
    if(href==='/arrivals'||documentLinks||href.startsWith('/settings#')||href==='/settings')location.assign(href);else router.push(href);
  }
  const Destination=documentLinks?'a':Link;
  const [reset,setReset]=useState(0);
  const logo=<WorkspaceBrand guest={guest} href={guest?'/book':home}/>;
  const navigation=<Sidebar key={current+':'+reset} model={model} close={close} documentLinks={documentLinks}/>;
  const utility=<>
    <button className="icon" data-tip="Feedback" aria-label="Feedback" onClick={()=>open('feedback')}><MessageCircle size={18}/></button>
    <button className={'icon '+s.theme} data-tip="Change theme" aria-label="Change theme" disabled={busy} onClick={()=>change('theme')}><Sun size={19}/><Moon size={18}/></button>
    <button className="icon" disabled={busy} onClick={()=>change('logout')} data-tip="Sign out" aria-label="Sign out"><LogOut size={18}/></button>
  </>;
  return <header className={s.header} data-guest={guest} data-width={model.width} onPointerOver={e=>delete e.currentTarget.dataset.silent} onFocus={e=>delete e.currentTarget.dataset.silent} onKeyDown={e=>{
    if(e.key==='Escape')e.currentTarget.dataset.silent='true';
  }}>
    <div className={s.rail}>{logo}{navigation}</div>
    <div className={s.bar}>
      <button className={'icon '+s.mobile} aria-label="Navigation" aria-expanded={panel==='menu'} onClick={()=>open('menu')}><Menu size={18}/>
        {model.branch&&<span>{model.branch.label}</span>}
      </button>
      {!model.branch&&<div className={s.brand}>{logo}</div>}
      <div className={s.crumbs}>
        {parent&&<><span>{parent}</span><ChevronRight aria-hidden/></>}
        <b>{path==='/'?'Dashboard':title??'Zingara'}</b>
      </div>
      <div className={s.tools}>
        <button className={'icon '+s.search} aria-label="Quick search" aria-keyshortcuts="Meta+k Control+k" data-tip="Quick search · ⌘K / Ctrl K" onClick={()=>open('commands')}><Search size={16}/><span>Search</span></button>
        <button className="icon" data-tip="Notifications" aria-label="Notifications" onClick={()=>open('notifications')}><Bell size={18}/></button>
        <div className={s.utility}>{utility}</div>
        <a href={settingsHref==='/settings'?'/settings#windows':settingsHref}
          onClick={()=>setReset(value=>value+1)} className="icon" aria-label={settingsHref.startsWith('/security')?'Account security':'Settings'}
          data-tip={settingsHref==='/settings'?'Settings':'Account security'}><Settings size={16}/></a>
        <button className={'icon '+s.profile} aria-label="Account menu" aria-expanded={panel==='account'} data-tip={user.name} onClick={()=>open('account')}>{user.name.trim().slice(0,1).toUpperCase()}</button>
      </div>
    </div>
    {error&&!panel&&<div className={s.toast} role="alert">{error}</div>}
    <dialog ref={dialog} className={panel==='commands'?s.palette:panel==='feedback'?s.modal:panel==='menu'?s.mobileDrawer:s.drawer}
      aria-label={panel?headings[panel]:undefined} onClick={e=>{if(e.target===dialog.current){
        const r=e.currentTarget.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
      }}} onCancel={e=>{e.preventDefault();close()}}>
      {panel&&<div className={s.row}><h2 className={panel==='commands'||panel==='menu'?s.hidden:undefined}>
        {panel==='feedback'&&sent?'Feedback received':headings[panel]}</h2>
        {panel==='commands'&&<><Search size={20}/><input type="search" role="combobox" aria-label="Search destinations and actions"
          aria-expanded aria-autocomplete="list" aria-controls="commands" aria-activedescendant={results.length?'cmd-'+index:undefined}
          maxLength={90} placeholder="Search pages and actions…" value={query} onChange={e=>{setQuery(e.target.value);setIndex(0);document.getElementById('commands')?.scrollTo(0,0)}}
          onKeyDown={e=>{
            if(!results.length||e.nativeEvent.isComposing)return;
            if(e.key==='Enter'){e.preventDefault();go(results[index].href)}
            if(e.key==='ArrowDown'||e.key==='ArrowUp'){
              e.preventDefault();const next=(index+(e.key==='ArrowDown'?1:-1)+results.length)%results.length;
              setIndex(next);document.getElementById('cmd-'+next)?.scrollIntoView({block:'nearest'});
            }
          }}/></>}
        <button className="icon" aria-label={'Close '+panel} onClick={close}><X size={19}/></button></div>}
      {panel==='commands'&&<>
        <div id="commands" role="listbox" aria-label="Results" className={s.results}>
          {results.map(({icon:Icon,label,href},i)=><button type="button" role="option" id={'cmd-'+i} key={href} aria-selected={i===index}
            tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>go(href)}><Icon size={17}/>{label}{index===i&&<CornerDownLeft size={15}/>}</button>)}
        </div><p className={s.hint}>↑ ↓ Navigate <span>↵ Open</span> <span>Esc Close</span></p>
      </>}
      {panel==='notifications'&&<Notifications staff={!guest} close={close} documentLinks={documentLinks}/>}
      {panel==='menu'&&<>{logo}{navigation}</>}
      {panel==='account'&&<>
        <div className={s.identity}><b>{user.name}</b><div>{utility}</div></div>
        {error&&<p role="alert">{error}</p>}
        {!!account.length&&<nav aria-label="Personal" className={s.mobileNav}>
          <h3 className="eyebrow">Personal</h3>
          {account.map(d=><Destination key={d.href} href={d.href} onClick={close}><d.icon size={16} aria-hidden/>{d.label}</Destination>)}
        </nav>}
      </>}
      {panel==='feedback'&&(sent?<p>Thank you. Your note is saved for review.</p>:<form onSubmit={e=>{e.preventDefault();change('feedback')}}>
        <label>{area}<textarea className="field" value={feedback} maxLength={2000} required rows={6} disabled={busy} onChange={e=>{setFeedback(e.target.value);key.current=crypto.randomUUID()}} placeholder="What worked well or needs attention?"/></label>
        {error&&<p role="alert">{error}</p>}
        <button className="primary" disabled={busy||!feedback.trim()}>{busy?'Saving…':'Submit feedback'}</button>
      </form>)}
    </dialog>
  </header>
}
