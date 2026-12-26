'use client';

import {useRef,useState,type FormEvent} from 'react';
import {money} from '../../lib/common';
import type {corporateRecord} from '../../lib/corporate-desk';
import s from '../desk.module.css';
import w from '../bookings/workspace.module.css';

type Props={record:ReturnType<typeof corporateRecord>;save:(input:Record<string,unknown>)=>void;busy:boolean};
const numbers=[
  ['originalBase','Original package excluding VAT'],['discount','Discount excluding VAT'],
  ['vat','VAT on discounted package'],['gratuity','Gratuity on original package'],['total','Revised total'],
];

export function Agreement({record,busy,save}:Props){
  const file=useRef<HTMLInputElement>(null);
  const [lines,update]=useState<string[]>([]);
  const [unconfirmed,flag]=useState(false);
  const [hashing,wait]=useState(false),[error,warn]=useState('');
  const [evidence,identify]=useState<{sourceDocument:string;sourceSha256:string}>();
  async function readSource(){
    const current=file.current?.files?.[0];
    identify(undefined);warn('');wait(!!current);
    if(!current)return;
    try{
      const hash=await crypto.subtle.digest('SHA-256',await current.arrayBuffer());
      if(file.current?.files?.[0]!==current)return;
      const sourceSha256=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
      identify({sourceDocument:current.name,sourceSha256});
    }catch{
      if(file.current?.files?.[0]===current)warn('Could not read this document. Select the source again.');
    }finally{if(file.current?.files?.[0]===current)wait(false)}
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!evidence||busy||hashing)return;
    const values=Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>;
    const addons=lines.map(id=>({id,name:values[id],description:values[id+'-detail'],amount:Number(values[id+'-price'])}));
    save({action:'components',total:Math.round(Number(values.total)*100),components:{...evidence,packageName:values.packageName,
      originalBase:Number(values.originalBase),discount:Number(values.discount),vat:Number(values.vat),gratuity:Number(values.gratuity),
      addons,requirements:{strictlyHalaal:Number(values.halaal??0),kosher:Number(values.kosher??0),
        sourceQuantity:values.quantity,allocationUnconfirmed:unconfirmed}}});
  }
  return <form className={s.card+' '+s.form} onSubmit={submit}>
    <h2>Reconcile Buyout</h2>
    <p>Current total · <strong className="money">{money(record.state.total)}</strong></p>
    <section className={w.group}>
    <label>Source document<input ref={file} type="file" className="field" required onChange={readSource}/></label>
    <small className={s.sub}>Only the file name and SHA-256 fingerprint are saved.</small>
    <label>Documented package name<input className="field" required name="packageName"/></label>
    </section>
    <section className={w.group}><h3>Package amounts</h3>
    <div className={w.fields}>{numbers.map(([name,label])=><label key={name}>{label} (R)
      <input name={name} type="number" required min={name==='originalBase'||name==='total'?'0.01':'0'} step="0.01" className="field"/>
    </label>)}</div>
    {lines.map(id=><div className={w.fields+' '+w.panel} key={id}>
      <label>Charge name<input required className="field" name={id}/></label>
      <label>Amount (R)<input className="field" type="number" step="0.01" required min="0" name={id+'-price'}/></label>
      <label>Description<input name={id+'-detail'} className="field"/></label>
      <button className="secondary" type="button" onClick={()=>update(lines.filter(v=>v!==id))}>Remove charge</button>
    </div>)}
    {lines.length<40&&<button type="button" className="secondary" onClick={()=>update([...lines,'custom-'+crypto.randomUUID()])}>Add charge</button>}
    </section>
    <section className={w.group}>
    <h3>Meal requirements</h3>
    <small className={s.sub}>For reconciliation only. Supplier orders remain unchanged.</small>
    <label>Quantity as recorded<input className="field" name="quantity" required={unconfirmed}/></label>
    <label><span><input type="checkbox" checked={unconfirmed} onChange={e=>flag(e.target.checked)}/> Allocation unconfirmed</span></label>
    {!unconfirmed&&<div className={s.grid}>
      <label>Strictly Halaal<input required min="0" max={record.state.guests} type="number" name="halaal" className="field"/></label>
      <label>Kosher<input required min="0" max={record.state.guests} type="number" name="kosher" className="field"/></label>
    </div>}
    </section>
    {error&&<p role="alert" className={s.error}>{error}</p>}
    <button className="primary" disabled={busy||hashing||!evidence}>{hashing?'Reading document…':'Save reconciliation'}</button>
  </form>;
}
