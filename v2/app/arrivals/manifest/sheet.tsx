'use client';

import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {Printer,RefreshCw,Download,ArrowLeft,ArrowRight} from 'lucide-react';
import type {Manifest} from '../../../lib/manifest';
import {arrivalLabel,manifestFloor,manifestView} from '../../../lib/manifest-filter';
import type {ManifestKind} from '../../../lib/manifest-scope';
import {money,showDate,venues,zones} from '../../../lib/common';
import s from '../../desk.module.css';
import css from '../check-in.module.css';
import m from './sheet.module.css';

export function Sheet({data:{show,rows,tables},kind,daily}:{data:Manifest;kind:ManifestKind;daily:boolean}){
  const router=useRouter();
  const [pending,refresh]=useTransition();
  const [query,search]=useState('');
  const [status,filter]=useState('active');
  const [area,zone]=useState('');
  const [reply,rsvp]=useState('');
  const [sort,order]=useState('table');
  const [busy,wait]=useState(false);
  const [error,report]=useState('');
  const {selected,totals}=manifestView(rows,query,status,area,reply,sort);
  const floor=kind==='floor';
  const lines=floor?manifestFloor(tables,selected,area,query):[];
  const empty=floor?!lines.length:!selected.length;
  async function download(){
    wait(true);report('');
    try{
      const response=await fetch('/api/manifest',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({show:show.id,kind,query,status,section:area,reply,sort})});
      if(!response.ok){
        const body=await response.json().catch(()=>null);
        report(response.status===401||response.status===403?'reauth':body?.error||'Could not prepare the workbook.');
        return;
      }
      const link=document.createElement('a');
      link.href=URL.createObjectURL(await response.blob());
      link.download=response.headers.get('content-disposition')?.split('"')[1]||'Zingara_Manifest.xlsx';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{report('Could not prepare the workbook. Try again.');}
    finally{wait(false);}
  }
  return <section className={s.wrap+' '+m.sheet+' '+(floor?m.floor:m.daily)}>
    <nav className={m.trail+' '+m.hide} aria-label="Manifests">
      <a className={s.link} href={'/arrivals?show='+show.id}><ArrowLeft size={15}/>Back to arrivals</a>
      {daily&&<Link className={s.link} prefetch={false} href={'/arrivals/manifest?show='+show.id+(floor?'':'&kind=floor')}>
        {floor?'Daily':'Floor'} manifest <ArrowRight size={15}/></Link>}
    </nav>
    <div className={s.top}>
      <div><p className="eyebrow">{venues[show.venue]} · {showDate(show.date)} · {show.time}</p><h1>{floor?'Floor':'Daily'} manifest</h1></div>
      <div className={s.actions+' '+m.hide}>
        <button className="icon" aria-label="Refresh manifest" disabled={pending}
          onClick={()=>refresh(()=>router.refresh())}><RefreshCw size={17}/></button>
        <button className="secondary" disabled={pending||empty} onClick={()=>window.print()}><Printer size={16}/>Print</button>
        <button className="primary" disabled={busy||pending||empty} onClick={download}><Download size={16}/>{busy?'Preparing…':'Download Excel'}</button>
      </div>
    </div>
    {error==='reauth'?<a className={s.link} href="/login?reauth=1" target="_blank" rel="noopener">Sign in again to download</a>:
      error&&<p className={s.error} role="alert">{error}</p>}
    <div className={s.tools+' '+m.hide}>
      <input className="field" type="search" aria-label="Find booking" placeholder="Name, table or reference" maxLength={180} value={query} onChange={e=>search(e.target.value)}/>
      <select className="field" aria-label="Booking status" value={status} onChange={e=>filter(e.target.value)}>
        <option value="active">Active bookings</option><option value="all">All bookings</option>
        <option value="arrived">Checked in</option><option value="partial">Partial arrival</option>
        <option value="review">Unreconciled</option><option value="unassigned">Unassigned</option>
        <option value="pending_payment">Pending payment</option><option value="cancelled">Cancelled</option>
        <option value="refunded">Refunded</option><option value="no_show">No show</option>
      </select>
      <select className="field" aria-label="Section" value={area} onChange={e=>zone(e.target.value)}>
        <option value="">All sections</option>{Object.entries(zones).map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </select>
      <select className="field" aria-label="RSVP" value={reply} onChange={e=>rsvp(e.target.value)}>
        <option value="">All RSVPs</option>{['Confirmed','Declined','Awaiting','Unknown'].map(v=><option key={v}>{v}</option>)}
      </select>
      {!floor&&<select className="field" aria-label="Sort by" value={sort} onChange={e=>order(e.target.value)}>
        <option value="table">By table</option><option value="name">Guest name</option><option value="section">Section</option>
        <option value="status">Booking status</option><option value="balance">Balance due</option>
      </select>}
    </div>
    {(query||status!=='active'||area||reply||sort!=='table')&&<div className={s.actions+' '+m.hide}>
      <button className={s.link} onClick={()=>{search('');filter('active');zone('');rsvp('');order('table')}}>Clear filters</button>
    </div>}
    <div className={s.tiles}>
      {[['Bookings',selected.length],['Guests',totals.guests],['Verified arrivals',totals.entered],
        ['Unreconciled bookings',totals.review],['Recorded balances',money(totals.balance)]].map(([title,value])=>
        <div className={s.tile} key={title}><span>{title}</span><strong className="money">{value}</strong></div>)}
    </div>
    <p className={s.sub} role="status">{pending?'Refreshing…':selected.length+' of '+rows.length+' bookings shown'} · Check tickets in Arrivals.</p>
    {floor?<div className={s.list} role="region" aria-label="Floor tables">
      {empty&&<p className={s.row}>No matching tables.</p>}
      {lines.map(({zone,code,status,guests,party,notes,primary},i)=><div key={i} className={s.row+' '+m.item}>
        <div><b>{code==='Requires floor assignment'?code:'Table '+code}</b>
          <small className="zone-key" data-zone={zone}>{zone?zones[zone]:'Unallocated'}</small></div>
        <div>{party?.name??'Vacant'}<small>{party?.company}</small><small>{party?.ref}</small></div>
        <div>{status!==code&&status}{guests>0&&<small>{guests} {guests===1?'guest':'guests'}</small>}</div>
        <div>{party&&arrivalLabel(party)}<small>{notes}</small></div>
        <div>{party&&primary&&party.balance>0&&<strong className={party.collect?css.balance:undefined}>{party.collect?'Balance Due':'Outstanding'} · <span className="money">{money(party.balance)}</span></strong>}
          <small>{party?.payment}</small></div>
      </div>)}
    </div>:<div className={s.list} role="region" aria-label="Manifest bookings">
      {!selected.length && <p className={s.row}>No matching bookings.</p>}
      {selected.map(r=><Link key={r.ref} href={'/bookings?selected='+encodeURIComponent(r.ref)} prefetch={false} className={s.row+' '+m.item}>
        <div><b>{r.name}</b><small>{r.ref} · {r.guests} {r.guests===1?'guest':'guests'}</small>
          {r.purchaser!==r.name&&<small>Booked by {r.purchaser}</small>}
          {r.names.filter(name=>name!==r.name).map((name,i)=><small key={i}>{name}</small>)}</div>
        <div>{r.tables.length?'Table '+r.tables.join(' + '):'Unassigned'}<small>{r.distribution?.summary??r.area}</small>
          {r.tables.length>0&&r.unassigned>0&&<small>{r.unassigned} unassigned</small>}</div>
        <div>{r.label}<small>RSVP · {r.rsvp}</small></div>
        <div>{arrivalLabel(r)}
          {r.valid!==null&&<small>Ticket status · {r.valid} valid</small>}</div>
        <div>{r.balance>0&&<strong className={r.collect?css.balance:undefined}>{r.collect?'Balance Due':'Outstanding'} · <span className="money">{money(r.balance)}</span></strong>}<small>{r.payment}</small></div>
      </Link>)}
    </div>}
  </section>;
}
