'use client';
import {ShieldCheck} from 'lucide-react';
import {SettingsModule} from './module';
import c from './settings.module.css';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {cookieConsentTextLimits,type CookieConsentConfig} from '@/lib/cookieConsentConfig';
import s from '../desk.module.css';

const banner=['bannerHeading','bannerDescription','acceptAllLabel','essentialOnlyLabel'] as const;
const choices=['preferencesHeading','essentialDescription','analyticsDescription','marketingDescription','savePreferencesLabel','footerLinkLabel'] as const;

export function PrivacyForm({config,revision}:{config:CookieConsentConfig;revision:number}){
  const router=useRouter();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
  const [preferences,select]=useState(false);
  return <SettingsModule title="Cookie & Privacy" icon={ShieldCheck} enabled={config.enabled} busy={busy}
    onDismiss={()=>{select(false);setError('');setSaved(false)}}
    summary={<><b>Policy version {config.consentVersion}</b><span>Cookie consent</span></>}>
    <div className={c.choice} role="group" aria-label="Cookie settings">
      <button type="button" aria-pressed={!preferences} onClick={()=>select(false)}>Banner</button>
      <button type="button" aria-pressed={preferences} onClick={()=>select(true)}>Preferences</button>
    </div>
    <form key={revision} className={s.form} onChange={()=>setSaved(false)} onSubmit={async event=>{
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
      {[false,true].map(pane=><fieldset key={String(pane)} hidden={pane!==preferences}>
      {(pane?choices:banner).map(key=><label key={key}>
        {key[0].toUpperCase()+key.slice(1).replace(/[A-Z]/g,letter=>' '+letter.toLowerCase())}
        {key.endsWith('Description')?<textarea name={key} className="field" defaultValue={config[key]} maxLength={cookieConsentTextLimits.description}/>:
          <input name={key} className="field" defaultValue={config[key]} maxLength={key.endsWith('Label')?cookieConsentTextLimits.label:cookieConsentTextLimits.heading}/>}
      </label>)}
      </fieldset>)}
      <label><span><input type="checkbox" name="reset"/> Ask visitors to choose again</span></label>
      {error&&<p role="alert">{error}</p>}
      <div className={c.footer}>
        {saved&&<p role="status">Preferences saved</p>}
        <button className="primary" disabled={busy}>Save privacy settings</button>
      </div>
    </form>
  </SettingsModule>;
}
