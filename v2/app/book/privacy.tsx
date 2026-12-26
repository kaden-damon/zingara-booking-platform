'use client';
import {useEffect,useState,useSyncExternalStore} from 'react';
import type {CookieConsentConfig} from '@/lib/cookieConsentConfig';
import {cookieConsentStorageKey,parseStoredConsent,createConsent,isConsentCurrent,cookieConsentChangedEvent,cookieConsentReadyEvent} from '@/lib/cookieConsent';
import s from '../desk.module.css';
import book from './book.module.css';
import {qaChoiceSaved} from './funnel';

const key='z2.'+cookieConsentStorageKey;
function snapshot(){
  try{return localStorage.getItem(key)||''}catch{return ''}
}
function subscribe(update:()=>void){
  window.addEventListener('storage',update);
  window.addEventListener(cookieConsentChangedEvent,update);
  return ()=>{window.removeEventListener('storage',update);window.removeEventListener(cookieConsentChangedEvent,update)};
}
export function Choices({config:c}:{config:CookieConsentConfig}){
  const value=useSyncExternalStore(subscribe,snapshot,()=>null);
  const stored=parseStoredConsent(value),current=isConsentCurrent(stored,c.consentVersion)?stored:null;
  const [edit,setEdit]=useState(false),[error,setError]=useState(false);
  const analytics=current?.analytics===true,marketing=current?.marketing===true;
  useEffect(()=>{
    if(value!==null)window.dispatchEvent(new CustomEvent(cookieConsentReadyEvent,{detail:{analytics,marketing}}));
  },[value,analytics,marketing]);
  function save(analytics:boolean,marketing:boolean){
    try{
      const choice=createConsent(c.consentVersion,{analytics,marketing});
      localStorage.setItem(key,JSON.stringify(choice));
      qaChoiceSaved(true,analytics&&current?.analytics===true);
      window.dispatchEvent(new CustomEvent(cookieConsentChangedEvent,{detail:choice}));
      setEdit(false);setError(false);
    }catch{
      qaChoiceSaved(false);
      setError(true);
    }
  }
  if(value===null)return null;
  return <footer className={s.wrap+' '+book.privacy}>
    {edit?<form className={s.card} onSubmit={event=>{
      event.preventDefault();const form=new FormData(event.currentTarget);save(form.has('analytics'),form.has('marketing'));
    }}>
      <h2>{c.preferencesHeading||'Cookie preferences'}</h2>
      <p><b>Essential</b> · {c.essentialDescription}</p>
      <label><input name="analytics" type="checkbox" defaultChecked={analytics}/> Analytics · {c.analyticsDescription}</label>
      <label><input name="marketing" type="checkbox" defaultChecked={marketing}/> Marketing · {c.marketingDescription}</label>
      <div className={book.actions}>
        <button className="primary">{c.savePreferencesLabel||'Save preferences'}</button>
        <button type="button" className="secondary" onClick={()=>setEdit(false)}>Cancel</button>
      </div>
    </form>:current?<button className={s.link} onClick={()=>setEdit(true)}>{c.footerLinkLabel||'Cookie preferences'}</button>:
    <section className={s.card}>
      {c.bannerHeading&&<h2>{c.bannerHeading}</h2>}
      <p>{c.bannerDescription}</p>
      <div className={book.actions}>
        <button className="primary" onClick={()=>save(true,true)}>{c.acceptAllLabel}</button>
        <button className="secondary" onClick={()=>save(false,false)}>{c.essentialOnlyLabel}</button>
        <button className={s.link} onClick={()=>setEdit(true)}>{c.managePreferencesLabel||'Manage preferences'}</button>
      </div>
    </section>}
    {error&&<p role="alert">Unable to save on this device. Optional tracking is off.</p>}
  </footer>;
}
