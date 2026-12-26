'use client';

import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {Printer,RefreshCw} from 'lucide-react';
import type {Manifest} from '../../../lib/manifest';
import {manifestView} from '../../../lib/manifest-filter';
import {money,showDate,venues,zones} from '../../../lib/common';
import s from '../../desk.module.css';
import css from '../check-in.module.css';
import m from './sheet.module.css';

export function Sheet({data:{show,rows}}:{data:Manifest}){
  const router=useRouter();
  const [pending,refresh]=useTransition();
  const [query,search]=useState('');
  const [status,filter]=useState('active');
  const [area,zone]=useState('');
  const [reply,rsvp]=useState('');
  const [sort,order]=useState('table');
  const {selected,totals}=manifestView(rows,query,status,area,reply,sort);
  return <section className={s.wrap+' '+m.sheet}>
    <div className={s.top}>
      <div><p className="eyebrow">{venues[show.venue]} · {showDate(show.date)} · {show.time}</p><h1>Daily manifest</h1></div>
      <div className={s.actions+' '+m.hide}>
        <a className={s.link} href={'/arrivals?show='+show.id}>Back to arrivals</a>
        <button className="icon" aria-label="Refresh manifest" disabled={pending}
          onClick={()=>refresh(()=>router.refresh())}><RefreshCw size={17}/></button>
        <button className="secondary" disabled={pending||!selected.length} onClick={()=>window.print()}><Printer size={16}/>Print</button>
      </div>
    </div>
    <div className={s.tools+' '+m.hide}>
      <input className="field" type="search" aria-label="Find booking" placeholder="Name, table or reference" value={query} onChange={e=>search(e.target.value)}/>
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
      <select className="field" aria-label="Sort by" value={sort} onChange={e=>order(e.target.value)}>
        <option value="table">By table</option><option value="name">Guest name</option><option value="section">Section</option>
        <option value="status">Booking status</option><option value="balance">Balance due</option>
      </select>
    </div>
    <div className={s.tiles}>
      {[['Bookings',selected.length],['Guests',totals.guests],['Verified arrivals',totals.entered],
        ['Unreconciled bookings',totals.review],['Recorded balances',money(totals.balance)]].map(([title,value])=>
        <div className={s.tile} key={title}><span>{title}</span><strong>{value}</strong></div>)}
    </div>
    <p className={s.sub} role="status">{pending?'Refreshing…':selected.length+' of '+rows.length+' bookings shown'} · Check tickets in Arrivals.</p>
    <div className={s.list} role="region" aria-label="Manifest bookings">
      {!selected.length && <p className={s.row}>No matching bookings.</p>}
      {selected.map(r=><Link key={r.ref} href={'/bookings?selected='+encodeURIComponent(r.ref)} prefetch={false} className={s.row+' '+m.item}>
        <div><b>{r.name}</b><small>{r.ref} · {r.guests} {r.guests===1?'guest':'guests'}</small>
          {r.purchaser!==r.name&&<small>Booked by {r.purchaser}</small>}
          {r.names.filter(name=>name!==r.name).map((name,i)=><small key={i}>{name}</small>)}</div>
        <div>{r.tables.length?'Table '+r.tables.join(' + '):'Unassigned'}<small>{r.area}</small></div>
        <div>{r.label}<small>RSVP · {r.rsvp}</small></div>
        <div>{r.entered===null?(r.imported?'Imported · Unreconciled':'Unreconciled'):r.entered+' of '+r.guests+' checked in'}
          {r.valid!==null&&<small>Ticket status · {r.valid} valid</small>}</div>
        <div>{r.balance>0&&<strong className={css.balance}>Balance Due · {money(r.balance)}</strong>}<small>{r.payment}</small></div>
      </Link>)}
    </div>
  </section>;
}
