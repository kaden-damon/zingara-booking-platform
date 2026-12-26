'use client';
import {useState} from 'react';
import {adminIpUndertaking as terms} from '@/lib/adminIpUndertaking';
import s from '../desk.module.css';
import {ShieldCheck} from 'lucide-react';
import css from '../security/security.module.css';

export function Terms(){
  const [agree,setAgree]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function submit(exit:boolean){
    setBusy(true);setError('');
    try{
      const response=await fetch(exit?'/api/auth':'/api/terms',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(exit?{action:'logout'}:{accepted:agree,version:terms.version})});
      if(response.ok||response.status===401){location.replace(exit||!response.ok?'/login':'/');return}
      throw Error();
    }catch{setError('Unable to confirm. Please try again.');setBusy(false)}
  }
  return <section className={s.wrap+' '+css.terms}><div className={s.card}><ShieldCheck size={26} aria-hidden/>
    <p className="eyebrow">Version 1.0 Platform Update</p>
    <h1>{terms.title}</h1>
    <p>We&apos;ve updated our platform access terms.</p>
    <p>As part of the Version 1.0 release, all staff with access to the Zingara Admin platform are required to review and accept the updated terms for authorised platform use, confidentiality, data handling, and security.</p>
    <p>Information and functionality available through Admin access is provided for authorised Zingara business purposes only and must not be copied, extracted, disclosed, or shared with unauthorised third parties.</p>
    <p>Please review the updated terms before continuing.</p>
    <a className={s.link} href="/terms?full=1" target="_blank" rel="noreferrer">View Full Terms</a>
    <p><label><input type="checkbox" checked={agree} disabled={busy} onChange={e=>setAgree(e.target.checked)}/> {terms.checkboxLabel}</label></p>
    {error&&<p role="alert">{error}</p>}
    <div className={s.actions}>
      <button className="primary" disabled={!agree||busy} onClick={()=>submit(false)}>Accept &amp; Continue</button>
      <button className="secondary" disabled={busy} onClick={()=>submit(true)}>Sign out</button>
    </div>
  </div></section>
}
