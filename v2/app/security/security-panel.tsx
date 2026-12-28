'use client';

import grid from '../settings/settings.module.css';
import {Surface} from '../settings/surface';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { Fingerprint, KeyRound, MonitorSmartphone, Plus, ShieldCheck } from 'lucide-react';
import type { PasskeyInfo } from '../../lib/passkeys';
import styles from './security.module.css';

const date=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'});

export function SecurityPanel({keys,fresh}:{keys:PasskeyInfo[];fresh:boolean}) {
  const router=useRouter();
  const [updating,update]=useTransition();
  const [busy,setBusy]=useState(false);
  const [stale,setStale]=useState(!fresh);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [removing,setRemoving]=useState('');
  const disabled=stale||busy||updating;

  async function change(action:'add'|'remove'|'revoke-others') {
    if (disabled) return;
    setBusy(true);
    setMessage('');
    setError('');
    const post=async(body:object)=>{
      const response=await fetch(action==='revoke-others'?'/api/auth':'/api/passkeys',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),
      });
      if (response.status===403) setStale(true);
      if (!response.ok) throw new Error();
      return response.json();
    };
    try {
      if (action==='add') {
        if (!browserSupportsWebAuthn()) {
          setError('This browser can’t create passkeys. Use your password to sign in.');
          return;
        }
        const optionsJSON=await post({action:'register-options'});
        const response=await startRegistration({optionsJSON});
        await post({action:'register',response});
        setMessage('Passkey added. You can use it at your next sign-in.');
      } else if (action==='remove') {
        await post({action,id:removing});
        setMessage('Passkey removed. You can delete its saved copy in your password manager.');
      } else {
        await post({action});
        setMessage('Signed out other devices.');
      }
      update(()=>router.refresh());
    } catch {
      setError(action==='add'?'Passkey setup wasn’t completed. Try again with an available device.':'Couldn’t confirm this change. Refresh and try again.');
    } finally {
      setBusy(false);
      setRemoving('');
    }
  }

  return <>
    {stale && <div className={styles.notice} role="status">
      <p>Sign in again before changing security settings.</p>
      <a className="primary" href="/login?reauth=1&next=security">Sign in again</a>
    </div>}
    {!stale && error && <p className={styles.error} role="alert">{error}</p>}
    {message && <p className={styles.success} role="status">{message}</p>}
    <div className={grid.modules}>
      <Surface title="Passkeys" icon={<Fingerprint aria-hidden/>} status={<small>{keys.length} added</small>}
        action={<button className="primary" disabled={disabled} onClick={()=>change('add')}><Plus size={15}/>Add passkey</button>}>
        Use your device lock instead of a password. You’ll still need a code from your authenticator.
      </Surface>
      <Surface title="Other devices" icon={<MonitorSmartphone aria-hidden/>}
        action={<button className="secondary" disabled={disabled} onClick={()=>change('revoke-others')}>Sign out other devices</button>}>
        End all other sessions and keep this one open.
      </Surface>
      <Surface title="Account recovery" icon={<ShieldCheck aria-hidden/>}>
        If you lose a passkey, sign in with your password. If you lose your authenticator, choose “Use a recovery code” at verification. After recovery, add your passkeys again.
      </Surface>
    </div>
    {!!keys.length&&<section className={styles.panel} aria-label="Registered passkeys">
      {keys.map(key=><div key={key.id} className={styles.row}>
        <div>
          <strong><KeyRound size={16}/>{key.backed_up?'Backed-up passkey':'Passkey'} · {key.id.slice(0,6)}</strong>
          <p>Added {date.format(key.created)} · {key.used?'Last used '+date.format(key.used):'Never used'} · SAST</p>
        </div>
        {removing===key.id?<div className={styles.actions}>
          <button className="secondary" disabled={disabled} onClick={()=>setRemoving('')}>Cancel</button>
          <button className={'secondary '+styles.remove} disabled={disabled} onClick={()=>change('remove')}>Confirm removal</button>
        </div>:<button className="secondary" disabled={disabled} onClick={()=>setRemoving(key.id)}>Remove passkey</button>}
      </div>)}
    </section>}
  </>;
}
