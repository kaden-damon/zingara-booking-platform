'use client';

import {returnTo} from '../../lib/destination';
import Image from 'next/image';
import { useState, useRef, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff, KeyRound, LifeBuoy, LockKeyhole, ShieldCheck } from 'lucide-react';
import { PasskeyButton } from './passkey-button';
import styles from './sign-in.module.css';

type Step='start'|'enrol'|'challenge'|'recover'|'signed-in';
const heading:Record<Step,string>={
  start:'Sign in',enrol:'Set up your authenticator',challenge:'Verify your sign-in',
  recover:'Use a recovery code','signed-in':'Save your recovery codes'
};

export function SignIn({next='/',support=false}:{next?:string;support?:boolean}) {
  const destination=returnTo(next);
  const [step,setStep]=useState<Step>('start');
  const [enrollment,setEnrollment]=useState<{secret:string;qr:string}>();
  const [recoveryCodes,setRecoveryCodes]=useState<string[]>([]);
  const [error,setError]=useState('');
  const [visible,setVisible]=useState(false);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const title=useRef<HTMLHeadingElement>(null);

  function change(next:Step) {
    if (next!=='enrol') setEnrollment(undefined);
    setStep(next);
    setError('');
    setVisible(false);
    title.current?.focus();
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    if (step==='signed-in') { window.location.replace(destination); return; }
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    const action=step==='start'||step==='recover' ? step : 'verify';
    if (step==='enrol' && fields.password!==fields.confirm) {
      setError('The passwords do not match.');
      return;
    }
    delete fields.confirm;
    setError('');
    lock.current=true;
    setBusy(true);
    try {
      const response=await fetch('/api/auth',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({...fields,action})
      });
      const result=await response.json();
      if (!response.ok) {
        if (response.status===410) change('start');
        setError(result.error || 'Sign-in is unavailable. Please try again.');
        return;
      }
      if (result.step==='signed-in') {
        if (!result.recoveryCodes) { window.location.replace(destination); return; }
        setRecoveryCodes(result.recoveryCodes);
      }
      if (result.step==='enrol') setEnrollment({secret:result.secret,qr:result.qr});
      change(result.step);
    } catch {
      setError('We couldn’t confirm your sign-in. Check your connection and try again.');
    } finally {
      lock.current=false;
      setBusy(false);
    }
  }

  const password=(fresh:boolean)=><label className={styles.label}>
    {fresh?'New password':'Password'}
    <span className={styles.password}>
      <input name="password" type={visible?'text':'password'} required minLength={fresh?14:1}
        maxLength={256} autoComplete={fresh?'new-password':'current-password'}
        placeholder={fresh?'At least 14 characters':'Password or first sign-in key'} />
      <button type="button" className={styles.visibility} onClick={()=>setVisible(v=>!v)}
        aria-label={visible?'Hide password':'Show password'} title={visible?'Hide password':'Show password'} aria-pressed={visible}>
        {visible?<EyeOff size={17}/>:<Eye size={17}/>}
      </button>
    </span>
  </label>;

  return <section className={styles.login} aria-label="Private access">
    <div className={styles.venue}>
      <div className={styles.focal}>
        <Image src="/brand/Mark.png" alt="Zingara" width={98} height={98} unoptimized loading="eager" className={styles.mark}/>
      </div>
    </div>
    <div className={styles.inner}>
      <div className={styles.content}>
        <div className={styles.labelLine}><LockKeyhole size={14} aria-hidden/>Private access</div>
        <h1 tabIndex={-1} ref={title} className={styles.heading}>{heading[step]}</h1>
        <form key={step} onSubmit={submit} className={styles.form} aria-busy={busy}>
          {step==='start' && <>
            <label className={styles.label}>Account
              <input name="login" required maxLength={32} autoComplete="username" autoCapitalize="none" spellCheck={false} />
            </label>
            {password(false)}
          </>}
          {step==='enrol' && enrollment && <>
            <p>Scan this code with your authenticator app.</p>
            <Image src={enrollment.qr} alt="Authenticator setup QR code" unoptimized
              width={178} height={178} className={styles.qr} />
            <details className={styles.details}>
              <summary>Enter a setup key instead</summary>
              <code>{enrollment.secret}</code>
            </details>
            {password(true)}
            <label className={styles.label}>Confirm new password
              <input name="confirm" type={visible?'text':'password'} autoComplete="new-password" required minLength={14} maxLength={256}/>
            </label>
          </>}
          {(step==='enrol'||step==='challenge') && <label className={styles.label}>Authenticator code
            <input name="code" className={styles.code} inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
              autoComplete="one-time-code" required placeholder="000000" />
          </label>}
          {step==='recover' && <>
            <p>Use one of your saved codes to connect a new authenticator. This signs you out on all devices. After setup, add your passkeys again.</p>
            <label className={styles.label}>Recovery code
              <input name="code" required autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={45}/>
            </label>
          </>}
          {step==='signed-in' && <>
            <p>Store these single-use codes in a safe place. You’ll need one if you lose your authenticator.</p>
            <div className={styles.codes}>{recoveryCodes.map((code,index)=><code key={index}>{code}</code>)}</div>
            <label className={styles.check}><input type="checkbox" required/>I’ve saved my recovery codes</label>
          </>}
          {error && <div role="alert" className={styles.error}><CircleAlert size={17} aria-hidden/>{error}</div>}
          <button className={'primary '+styles.submit} type="submit" disabled={busy}>
            {busy?'Checking…':step==='challenge'||step==='enrol'?'Verify':'Continue'}
            {step==='challenge'||step==='enrol'?<ShieldCheck size={17} aria-hidden="true"/>:<ArrowRight size={17} aria-hidden="true"/>}
          </button>
          {step==='start' && <PasskeyButton disabled={busy} error={setError} verified={()=>change('challenge')}
            pending={value=>{lock.current=value;setBusy(value);}}/>}
          {support&&step==='start'&&<a className={styles.link} href="/contact"><LifeBuoy size={15} aria-hidden/>Guest support</a>}
          {step==='challenge' && <button type="button" className={styles.link} disabled={busy}
            onClick={()=>change('recover')}><KeyRound size={15}/>Use a recovery code</button>}
          {step==='recover' && <button type="button" className={styles.link} disabled={busy}
            onClick={()=>change('challenge')}>Use my authenticator</button>}
          {step!=='start' && step!=='signed-in' && <button type="button" className={styles.link} disabled={busy}
            onClick={()=>change('start')}><ArrowLeft size={15} aria-hidden/>Back to sign in</button>}
        </form>
      </div>
    </div>
  </section>;
}
