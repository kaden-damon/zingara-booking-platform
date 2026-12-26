'use client';
import {useEffect} from 'react';

export function ArrivalRuntime(){
  useEffect(()=>{
    if(window.isSecureContext&&'serviceWorker' in navigator){
      // Never store API responses, tickets, camera frames or offline admissions.
      void navigator.serviceWorker.register('/arrivals-sw.js',{scope:'/arrivals',updateViaCache:'none'})
        .catch(()=>{/* Online entry remains available in browsers without worker support. */});
    }
  },[]);
  return null;
}
