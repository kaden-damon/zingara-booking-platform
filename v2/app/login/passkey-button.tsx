'use client';

import { Fingerprint } from 'lucide-react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';

type Props={disabled:boolean;pending:(value:boolean)=>void;verified:()=>void;error:(value:string)=>void};

export function PasskeyButton({disabled,pending,verified,error}:Props) {
  async function signIn() {
    if (!browserSupportsWebAuthn()) {
      error('This browser can’t use passkeys. Use your password instead.');
      return;
    }
    pending(true);
    error('');
    try {
      const post=(body:object)=>fetch('/api/passkeys',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),
      });
      const options=await post({action:'sign-in-options'});
      if (!options.ok) throw new Error();
      const response=await startAuthentication({optionsJSON:await options.json()});
      const result=await post({action:'sign-in',response});
      if (!result.ok || (await result.json()).step!=='challenge') throw new Error();
      verified();
    } catch {
      error('Your passkey wasn’t verified. Try again or use your password.');
    } finally {
      pending(false);
    }
  }
  return <button className="secondary" type="button" disabled={disabled} onClick={signIn}>
    <Fingerprint size={18} aria-hidden="true"/>Use a passkey
  </button>;
}
