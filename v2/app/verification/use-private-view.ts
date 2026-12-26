'use client';

import {useEffect} from 'react';

// A history restoration can otherwise display the previous actor's form,
// challenge or result without running the server authentication checks.
export function usePrivateView() {
  useEffect(()=>{
    function hide(event:PageTransitionEvent) {
      if (event.persisted) document.documentElement.style.visibility='hidden';
    }
    function show(event:PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',show);
    return ()=>{
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',show);
    };
  },[]);
}
