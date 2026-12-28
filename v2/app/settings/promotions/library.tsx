'use client';
import {Tags,TicketCheck,Clock3} from 'lucide-react';
import {Surface} from '../surface';
import {ShowField,DateField} from '../../picker';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useState,useTransition,type FormEvent} from 'react';
import {money,venues} from '../../../lib/common';
import type {PromotionDesk} from '../../../lib/promotions-settings';
import {Editor} from '../editor';
import c from '../settings.module.css';
import s from '../../desk.module.css';

type Promotion=PromotionDesk['promotions'][number];
const display=(input:string)=>input.replace('T',' ');
export function PromotionLibrary({data}:{data:PromotionDesk}){
  const router=useRouter();
  const [form,edit]=useState<Promotion|'new'|null>(null);
  const [location,choose]=useState('');
  const [show,select]=useState('');
  const [busy,run]=useTransition();
  const [error,fail]=useState('');
  const [notice,notify]=useState('');
  const current=form&&form!=='new'?form:null;
  function open(promo:Promotion|'new'|null){
    edit(promo);fail('');notify('');
    choose(promo&&promo!=='new'?promo.location??'':'');
    select(promo&&promo!=='new'&&promo.showId?String(promo.showId):'');
  }
  function save(body:Record<string,unknown>,message:string){
    if(busy)return;
    run(async()=>{
      fail('');notify('');
      try{
        const res=await fetch('/api/settings/promotions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        if([401,403].includes(res.status)){fail('reauth');return}
        if(!res.ok){fail((await res.json()).error||'Check the promotion details.');return}
        open(null);notify(message);router.refresh();
      }catch{fail('Refresh and check the saved promotion before trying again.')}
    });
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fields=Object.fromEntries(new FormData(e.currentTarget));
    save({...fields,location:location||null,showId:show?Number(show):null,discountValue:Number(fields.discountValue),
      usageLimit:fields.usageLimit?Number(fields.usageLimit):null,
      ...(current?{action:'edit',id:current.id,revision:current.revision}:{action:'create'})},
      current?'Changes saved.':'Promo code saved disabled.');
  }
  const feedback=error==='reauth'?<a className={s.link} target="_blank" rel="noopener" href="/login?reauth=1">Sign in again to save ↗</a>:
      error&&<p className={s.error} role="alert">{error}</p>;
  const shows=data.shows.filter(row=>!location||row.venue===location);
  return <>
    <div className={c.modules}>
      <Surface title="Promo Library" icon={<Tags aria-hidden/>} status={<small>{data.promotions.length} codes</small>}
        action={      <button className="primary" disabled={busy} onClick={()=>open('new')}>New promo code</button>}>
        {data.promotions.length?data.promotions.filter(p=>p.active).length+' enabled':'No promo codes.'}
      </Surface>
      <Surface title="Redemptions" icon={<TicketCheck aria-hidden/>} status={<small>All codes</small>}>
        <strong>{data.promotions.reduce((n,p)=>n+p.redemptionCount,0)} redeemed</strong>
      </Surface>
      <Surface title="Reservations" icon={<Clock3 aria-hidden/>} status={<small>All codes</small>}>
        <strong>{data.promotions.reduce((n,p)=>n+p.reserved,0)} held</strong>
      </Surface>
    </div>
    {form&&<Editor title={current?'Edit promo code':'New promo code'} busy={busy} onDismiss={()=>open(null)}>
    <form key={current?.id??'new'} className={s.form} onSubmit={submit} aria-label="Promotion">
      <div><h3>Code &amp; discount</h3>
      <div className={s.grid}>
        <label>Promo code<input name="code" className="field" maxLength={80} autoComplete="off" required defaultValue={current?.code}/></label>
        <label>Internal name<input name="name" className="field" maxLength={254} required defaultValue={current?.name}/></label>
        <label>Discount type<select name="discountType" className="field" defaultValue={current?.discountType}>
          <option value="percentage">Percentage</option><option value="fixed">Fixed amount (R)</option></select></label>
        <label>Discount value<input name="discountValue" className="field" type="number" min="0.01" step="0.01" required defaultValue={current?.discountValue}/></label>
      </div></div>
      <div><h3>Availability</h3>
      <div className={s.grid}>
        <label>Valid from (SAST)<DateField name="validFrom" className="field" type="datetime-local" defaultValue={current?.validFrom}/></label>
        <label>Valid until (SAST)<DateField name="validUntil" className="field" type="datetime-local" defaultValue={current?.validUntil}/></label>
        <label>Venue<select className="field" value={location} onChange={e=>{choose(e.target.value);select('')}}>
          <option value="">All venues</option>{Object.entries(venues).map(([id,v])=><option key={id} value={id}>{v}</option>)}</select></label>
        <label>Show<ShowField className="field" value={show} onChange={e=>select(e.target.value)}>
          <option value="">All shows</option>
          {show&&!shows.some(s=>s.id===Number(show))&&<option value={show}>Show #{show}</option>}
          {shows.map(s=><option data-day={s.label.slice(0,10)} key={s.id} value={s.id}>{s.label}</option>)}</ShowField></label>
        <label>Usage limit<input name="usageLimit" className="field" type="number" min="1" step="1" placeholder="Unlimited" defaultValue={current?.usageLimit??''}/></label>
      </div></div>
      {!current&&<p className={s.sub}>New promo codes are saved disabled. Activate the code from the Promo Library after review.</p>}
      {current?.active&&<p className={s.sub}>This code is enabled. Changes apply immediately.</p>}
      {feedback}
      <div className={c.footer}><button className="primary" disabled={busy}>Save promo code</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>open(null)}>Cancel</button></div>
    </form></Editor>}
    {notice&&<p role="status" className={s.ok}>{notice}</p>}
    {!form&&feedback}
    {!!data.promotions.length&&<div className={s.list+' '+c.library}>
      {data.promotions.map(p=><article key={p.id} className={s.row}>
        <div><div data-code><b>{p.code}</b> <span className={s.pill}>{p.status}</span></div>
          <small>{p.name} · {p.discountType==='percentage'?p.discountValue+'%':money(Math.round(p.discountValue*100))}
            {' · '}{p.location?venues[p.location]:'All venues'}{p.showId?' · #'+p.showId:''}</small>
          {(p.validFrom||p.validUntil)&&<small>{display(p.validFrom)||'No start date'} – {display(p.validUntil)||'No end date'} SAST</small>}
          <small>{p.redemptionCount} redeemed · {p.reserved} held · {p.usageLimit?'Limit '+p.usageLimit:'Unlimited'} · <span className="money">{money(p.totalDiscountGiven)}</span> given</small>
        </div>
        <div className={s.actions}>
          {p.redeemedAs.map(code=><Link key={code} className={s.link} href={'/bookings?promo='+encodeURIComponent(code)}>
            {code===p.code?'Bookings':'Bookings · '+code}</Link>)}
          <button className="secondary" disabled={busy||!!form} onClick={()=>open(p)}>Edit</button>
          <button className="secondary" disabled={busy||!!form} onClick={()=>save({action:p.active?'disable':'activate',id:p.id,revision:p.revision},
            p.active?'Promo code disabled.':'Promo code activated.')}>{p.active?'Disable':'Activate'}</button>
        </div>
      </article>)}
    </div>}
  </>;
}
