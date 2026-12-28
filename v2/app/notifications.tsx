'use client';

import {venueCopy} from '../lib/show-wording';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {ArrowRight,Bell,Inbox,Mail} from 'lucide-react';
import s from './shell.module.css';

type Notice={title:string;at:number;source:string;href:string;unread?:boolean};
type Feed={items:Notice[];operational:boolean;resolutions:boolean;unread?:number};
const date=new Intl.DateTimeFormat('en-ZA',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Africa/Johannesburg'});
export function Notifications({staff,close,documentLinks}:{staff:boolean;close:()=>void;documentLinks:boolean}){
  const [feed,setFeed]=useState<Feed|null>(),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/communications/notifications?staff='+Number(staff),{signal:controller.signal,cache:'no-store'})
      .then(res=>res.ok?res.json():Promise.reject())
      .then(rows=>{if(!controller.signal.aborted)setFeed(rows)})
      .catch(()=>{if(!controller.signal.aborted)setFeed(null)});
    return ()=>controller.abort();
  },[staff,attempt]);
  const Destination=documentLinks?'a':Link;
  return <>
    <div className={s.inboxes}>
      <Destination className="secondary" href="/communications?mine=1" onClick={close}><Mail size={16}/> My messages</Destination>
      {feed?.resolutions&&<Destination className="secondary" href="/communications?issues=1" onClick={close}><Inbox size={16}/> Issue resolutions</Destination>}
    </div>
    {feed?.operational&&<Destination href="/communications/operations" onClick={close} className={s.activity}>
      <span>Operational notices{feed.unread!==undefined&&<small>{feed.unread} unread</small>}</span><ArrowRight size={17}/>
    </Destination>}
    <h3 className="eyebrow">Recent activity</h3>
    {feed===undefined?<p role="status">Loading notifications…</p>:feed===null?<p role="alert">Notifications unavailable. <button className="secondary" onClick={()=>{setFeed(undefined);setAttempt(n=>n+1)}}>Retry</button></p>:
    feed.items.length?feed.items.map((item,i)=><Destination className={s.notice} href={item.href} key={i} data-unread={item.unread} onClick={close}>
      <span><small>{item.unread&&'Unread · '}{item.source} · {date.format(item.at)}</small>{venueCopy(item.title)}</span><ArrowRight size={16}/>
    </Destination>):<div className={s.empty}><Bell size={24}/><b>No recent notifications</b><p>New messages{feed.operational?' and staff updates':feed.resolutions?' and issue resolutions':''} will appear here.</p></div>}
  </>
}
