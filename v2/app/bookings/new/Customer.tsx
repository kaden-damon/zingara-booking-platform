'use client';

import {useEffect,useState} from 'react';
import type {SaleCustomer} from '../../../lib/staff-sale-customer';
import s from '../../desk.module.css';
import w from '../workspace.module.css';

const empty={first:'',last:'',email:'',phone:''};
type Results={lookup:string;matches:SaleCustomer[];more?:boolean;error?:string};

export function Customer({show,clear}:{show:number;clear:()=>void}){
  const [values,setValues]=useState(empty);
  const [selected,select]=useState<SaleCustomer>();
  const [result,setResult]=useState<Results>();
  const lookup=selected?'':values.email.trim()||values.phone.trim()||(values.first+' '+values.last).trim();
  const current=result?.lookup===lookup?result:undefined;
  useEffect(()=>{
    const valid=lookup.includes('@')?/^[^\s@]+@[^\s@]+$/.test(lookup):
      lookup.replace(/\D/g,'').length>=7||lookup.replace(/[^\p{L}' -]/gu,' ').trim().length>=2;
    if(!valid)return;
    const controller=new AbortController();
    const timer=window.setTimeout(async()=>{
      try{
        const response=await fetch('/api/bookings/staff-sale/customer',{method:'POST',signal:controller.signal,
          headers:{'Content-Type':'application/json'},body:JSON.stringify({show,lookup})});
        const body=await response.json();
        if(controller.signal.aborted)return;
        if(response.ok&&Array.isArray(body.matches))setResult({lookup,matches:body.matches,more:body.more});
        else throw Error();
      }catch{
        if(!controller.signal.aborted)setResult({lookup,matches:[],error:'Customer lookup is temporarily unavailable.'});
      }
    },300);
    return ()=>{window.clearTimeout(timer);controller.abort()};
  },[lookup,show]);

  function choose(person?:SaleCustomer){
    clear();
    select(person);
    setResult(undefined);
    setValues(person?{first:person.first,last:person.last,email:person.email,phone:person.phone}:empty);
  }
  const field=(name:keyof typeof empty)=>({
    name,value:values[name],className:'field',readOnly:!!selected,
    onChange:(event:React.ChangeEvent<HTMLInputElement>)=>setValues({...values,[name]:event.target.value})
  });
  return <>
    <div className={w.fields}>
      <label>First name<input {...field('first')} required maxLength={120}/></label>
      <label>Last name<input {...field('last')} required maxLength={120}/></label>
    </div>
    <div className={w.fields}>
    <label>Email (optional)<input {...field('email')} type="email" maxLength={254}/></label>
    <label>Mobile (optional)<input {...field('phone')} type="tel" maxLength={40}/></label>
    </div>
    {selected&&<div className={s.bar}>
      <input type="hidden" name="customerId" value={selected.id}/>
      <input type="hidden" name="customerStamp" value={selected.stamp}/>
      <span className={s.pill}>Existing customer</span>
      <button type="button" className={s.link} onClick={()=>choose()}>Use another customer</button>
    </div>}
    {current?.error&&<p className={s.error} role="alert">{current.error}</p>}
    {!!current?.matches.length&&<div className={s.list} role="group" aria-label="Select existing customer">
      <div className={s.row}><b>Select existing customer</b></div>
      {current.matches.map(person=><div className={s.row} key={person.id}>
        <button className={s.link} type="button" onClick={()=>choose(person)}>{person.first} {person.last}</button>
        <small>{[person.email,person.phone].filter(Boolean).join(' · ')}</small>
      </div>)}
      {current.more&&<div className={s.row}><small>Enter an email or mobile to narrow the results.</small></div>}
    </div>}
  </>;
}
