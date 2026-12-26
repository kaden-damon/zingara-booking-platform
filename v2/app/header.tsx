'use client';

import Image from 'next/image';
import Link from 'next/link';
import {usePathname,useRouter,useSearchParams} from 'next/navigation';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Bell,ChevronDown,CornerDownLeft,LogOut,Menu,MessageCircle,Moon,Search,Sun,X} from 'lucide-react';
import type {Actor} from '../lib/common';
import {destinations,type Destination} from './navigation';
import {Notifications} from './notifications';
import s from './shell.module.css';

const json=(path:string,body:unknown)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
type Panel='commands'|'notifications'|'menu'|'feedback';
const headings={commands:'Quick search',notifications:'Notifications',menu:'Navigation',feedback:'Share feedback'};
export function Header({user,permitted,analytics}:{user:Actor;permitted:string[];analytics:boolean}){
  const path=usePathname(),router=useRouter(),params=useSearchParams();
  const issues=path==='/communications'&&params.get('issues')==='1';
  const {groups,actions,account,guest,current}=destinations(user,permitted,analytics,path,
    !issues&&path==='/communications'&&params.get('mine')==='1',issues,path==='/book'&&(params.get('mine')==='1'||params.has('ref')));
  const [menu,setMenu]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [panel,setPanel]=useState<Panel|null>(null),[query,setQuery]=useState(''),[index,setIndex]=useState(0);
  const [feedback,setFeedback]=useState(''),[sent,setSent]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),key=useRef(''),bar=useRef<HTMLDivElement>(null);
  const entries=[...actions,...groups.flatMap(g=>g.items),...account];
  const exact=entries.some(d=>d.href===current);
  const matches=({href}:Destination)=>href===current||(!exact&&href!=='/'&&current.startsWith(href+'/'));
  const activeGroup=(items:Destination[])=>path==='/communications/reviews/report'?items.some(d=>d.href==='/reports'):items.some(d=>matches(d)||(d.href!=='/'&&current.startsWith(d.href+'/'))||
    (path==='/payments'&&d.href==='/payments/reconciliation'));
  const area=entries.find(matches)?.area??(path==='/payments'?'Payments':'Home');
  const documentLinks=path==='/arrivals';
  const term=query.trim(),results=entries.filter(d=>(d.label+' '+d.area).toLowerCase().includes(term.toLowerCase()));
  if(term){
    const search=(href:string,label:string,area:string)=>results.push({href,label,icon:Search,area});
    const value=encodeURIComponent(term);
    if(!guest&&permitted.includes('/bookings'))search('/bookings?q='+value,'Search bookings for “'+term+'”','Bookings');
    if(!guest&&permitted.includes('/customers'))search('/customers?search='+value,'Search customers for “'+term+'”','Customers');
    search('/communications?mine=1&search='+value,'Search my messages for “'+term+'”','Communications');
  }
  const open=useCallback((next:Panel)=>{
    setSent(false);setMenu('');setError('');setQuery('');setIndex(0);setPanel(next);
  },[]);
  const close=()=>{setMenu('');dialog.current?.close()};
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
    const dismiss=(e:Event)=>{if(!bar.current?.contains(e.target as Node))setMenu('')};
    document.addEventListener('keydown',shortcut);
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    return ()=>{
      document.removeEventListener('keydown',shortcut);
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('focusin',dismiss);
    };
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
    if(href==='/arrivals'||documentLinks)location.assign(href);else router.push(href);
  }
  function link(d:Destination,compact=false){
    const content=<>{!compact&&<d.icon size={17} aria-hidden/>}{d.label}</>;
    const attrs={href:d.href,onClick:close,'aria-current':matches(d)?'page' as const:undefined};
    return d.href==='/arrivals'||documentLinks?<a key={d.href} {...attrs}>{content}</a>:<Link prefetch={false} key={d.href} {...attrs}>{content}</Link>;
  }
  const utility=<>
    <button className="icon" data-tip="Feedback" aria-label="Feedback" onClick={()=>open('feedback')}><MessageCircle size={18}/></button>
    <button className={'icon '+s.theme} data-tip="Change theme" aria-label="Change theme" disabled={busy} onClick={()=>change('theme')}><Sun size={19}/><Moon size={18}/></button>
    <button className="icon" disabled={busy} onClick={()=>change('logout')} data-tip="Sign out" aria-label="Sign out"><LogOut size={18}/></button>
  </>;
  return <header className={s.header} data-guest={guest} onPointerOver={e=>delete e.currentTarget.dataset.silent} onFocus={e=>delete e.currentTarget.dataset.silent} onKeyDown={e=>{
    if(e.key==='Escape')e.currentTarget.dataset.silent='true';
    if(e.key==='Escape'&&menu){bar.current?.querySelector<HTMLButtonElement>('button[aria-expanded=true]')?.focus();setMenu('')}
  }}>
    <div className={s.bar}>
      <a href={guest?'/book':'/'} className={s.logo} aria-label="Zingara home">
        <Image width={100} height={100} alt="Zingara" src="/brand/zingara-logo-landing.svg" priority/>
      </a>
      <nav className={s.nav} aria-label="Main" ref={bar}>
        {groups.map(({items,label},i)=>items.length===1?link(items[0],true):<div className={s.group} key={label}
          onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setMenu(prev=>prev===label?'':prev)}}>
          <button aria-expanded={menu===label} aria-controls={menu===label?'group-'+i:undefined} data-active={activeGroup(items)}
            onClick={()=>setMenu(menu===label?'':label)}>{label}<ChevronDown size={14} aria-hidden/></button>
          {menu===label&&<div className={s.dropdown} id={'group-'+i}>{items.map(d=>link(d))}</div>}
        </div>)}
      </nav>
      <div className={s.tools}>
        <button className={'icon '+s.search} aria-label="Quick search" aria-keyshortcuts="Meta+k Control+k" data-tip="Quick search · ⌘K / Ctrl K" onClick={()=>open('commands')}><Search size={18}/><kbd>⌘K</kbd></button>
        <button className="icon" data-tip="Notifications" aria-label="Notifications" onClick={()=>open('notifications')}><Bell size={18}/></button>
        <div className={s.utility}>{utility}</div>
        <button className={'icon '+s.profile} aria-label="Account menu" data-tip={user.name} onClick={()=>open('menu')}>{user.name.trim().slice(0,1).toUpperCase()}</button>
        <button className={'icon '+s.mobile} aria-label="Navigation" onClick={()=>open('menu')}><Menu size={20}/></button>
      </div>
    </div>
    {error&&!panel&&<div className={s.toast} role="alert">{error}</div>}
    <dialog ref={dialog} className={panel==='commands'?s.palette:panel==='feedback'?s.modal:s.drawer}
      aria-label={panel?headings[panel]:undefined} onClick={e=>{if(e.target===dialog.current){
        const r=e.currentTarget.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
      }}} onClose={()=>{setPanel(null);setError('')}}>
      {panel&&<div className={s.row}><h2 className={panel==='commands'?s.hidden:undefined}>
        {panel==='feedback'&&sent?'Feedback received':panel==='menu'?<><span className={s.wide}>My account</span><span className={s.narrow}>Navigation</span></>:headings[panel]}</h2>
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
      {panel==='menu'&&<>
        <div className={s.identity}><b>{user.name}</b><div>{utility}</div></div>
        {error&&<p role="alert">{error}</p>}
        <nav aria-label="Workspace navigation" className={s.mobileNav}>
          {groups.map(({items,label})=>{
            const Icon=items[0].icon;
            return <div className={s.mobileGroup} key={label}>
              {items.length>1&&!guest?<details open={activeGroup(items)}>
                <summary><Icon size={17} aria-hidden/>{label}</summary>
                {items.map(d=>link(d))}
              </details>:items.map(d=>link(d))}
            </div>
          })}
          <h3 className="eyebrow">Personal</h3>{account.map(d=>link(d))}
        </nav>
      </>}
      {panel==='feedback'&&(sent?<p>Thank you. Your note is saved for review.</p>:<form onSubmit={e=>{e.preventDefault();change('feedback')}}>
        <label>{area}<textarea className="field" value={feedback} maxLength={2000} required rows={6} disabled={busy} onChange={e=>{setFeedback(e.target.value);key.current=crypto.randomUUID()}} placeholder="What worked well or needs attention?"/></label>
        {error&&<p role="alert">{error}</p>}
        <button className="primary" disabled={busy||!feedback.trim()}>{busy?'Saving…':'Submit feedback'}</button>
      </form>)}
    </dialog>
  </header>
}
