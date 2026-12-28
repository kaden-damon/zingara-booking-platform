'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {cookieConsentTextLimits,type CookieConsentConfig} from '@/lib/cookieConsentConfig';
import s from '../desk.module.css';

export function PrivacyForm({config,revision}:{config:CookieConsentConfig;revision:number}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
  return <details className={s.card}>
    <summary>Cookie &amp; Privacy · Version {config.consentVersion}</summary>
    <form className={s.form} onChange={()=>setSaved(false)} onSubmit={async event=>{
      event.preventDefault();setBusy(true);setError('');
      const data=new FormData(event.currentTarget);
      const {enabled,reset,...fields}=Object.fromEntries(data);
      try{
        const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action:'privacy',revision,reset:!!reset,config:{...config,...fields,enabled:!!enabled}})});
        if(!response.ok){setError((await response.json()).error||'Sign in again.');return}
        setSaved(true);router.refresh();
      }catch{setError('Refresh and check the saved settings.')}
      finally{setBusy(false)}
    }}>
      <label><span><input type="checkbox" name="enabled" defaultChecked={config.enabled}/> Show cookie choices</span></label>
      {Object.entries(config).map(([key,value])=>key!=='managePreferencesLabel'&&typeof value==='string'&&<label key={key}>
        {(key[0].toUpperCase()+key.slice(1)).replace(/[A-Z]/g,letter=>' '+letter.toLowerCase()).trim()}
        {key.endsWith('Description')?<textarea name={key} className="field" defaultValue={value} maxLength={cookieConsentTextLimits.description}/>:
          <input name={key} className="field" defaultValue={value} maxLength={key.endsWith('Label')?cookieConsentTextLimits.label:cookieConsentTextLimits.heading}/>}
      </label>)}
      <label><span><input type="checkbox" name="reset"/> Ask visitors to choose again</span></label>
      <button className="secondary" disabled={busy}>Save privacy settings</button>
      {error&&<p role="alert">{error}</p>}
      {saved&&<p role="status">Preferences saved</p>}
    </form>
  </details>;
}
