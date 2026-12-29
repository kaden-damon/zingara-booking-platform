'use client';

import {useCallback,useEffect,useRef} from 'react';
import {canInitializeConsentCategory,cookieConsentChangedEvent,cookieConsentStorageKey,parseStoredConsent} from '@/lib/cookieConsent';
import {normalizeAdvertisingAttribution} from '@/lib/advertisingAttribution';
import type {Venue} from '../../lib/common';

const choiceKey='z2.'+cookieConsentStorageKey;
const metrics='z2.qa.anonymous-visit';
const tab='z2.qa.anonymous-journey';
const timeout=30*60000;
const valid=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-)4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
type Kind='site_view'|'journey_started'|'show_selected'|'seating_selected'|'guest_details_completed';
type StorageArea=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
let failedChoice=false;

export function qaChoiceSaved(success:boolean,keepAnalytics=false){
  failedChoice=!success;
  if(!success||!keepAnalytics)clearQaVisit();
}

export function clearQaVisit(){
  try{localStorage.removeItem(metrics)}catch{}
  try{sessionStorage.removeItem(tab)}catch{}
}

export function qaBookingEvent(browser:StorageArea,windowTab:StorageArea,seen:Set<string>,
  version:number,kind:Kind,venue:Venue|null,selection:string){
  const consent=parseStoredConsent(browser.getItem(choiceKey));
  if(failedChoice||!consent||!canInitializeConsentCategory('analytics',consent,version)){
    seen.clear();
    browser.removeItem(metrics);
    windowTab.removeItem(tab);
    return;
  }
  const now=Date.now();
  const prior=JSON.parse(browser.getItem(metrics)??'null');
  const same=prior?.version===version&&now>=prior.at&&valid(prior?.visitor)&&valid(prior?.visit);
  const visitor=same?prior.visitor:crypto.randomUUID();
  const visit=same&&now-prior.at<timeout?prior.visit:crypto.randomUUID();
  const priorTab=JSON.parse(windowTab.getItem(tab)??'null');
  const journey=priorTab?.visit===visit&&valid(priorTab?.journey)?priorTab.journey:crypto.randomUUID();
  const signature=visit+'-'+kind+'-'+selection;
  if(seen.has(signature))return;
  browser.setItem(metrics,JSON.stringify({version,visitor,visit,at:now}));
  windowTab.setItem(tab,JSON.stringify({visit,journey}));
  seen.add(signature);
  return {event:crypto.randomUUID(),visitor,visit,journey,version,kind,venue,analytics:true};
}

// Match the released traffic categories without sending a URL, host, click ID
// or arbitrary campaign text. Only the current, consented landing tags qualify.
function referral(referrer:string,hostname:string){
  if(!referrer)return 'direct';
  try{
    const host=new URL(referrer).hostname.toLowerCase();
    if(host===hostname)return 'zingara';
    if(host==='fb.com')return 'facebook';
    for(const name of ['google','facebook','instagram','tiktok','bing'])
      if(host.startsWith(name+'.')||host.includes('.'+name+'.'))return name;
    return 'other-referral';
  }catch{return 'unknown'}
}

export async function landingSource(referrer:string,hostname:string,search:string,browser:StorageArea,version:number){
  const consent=parseStoredConsent(browser.getItem(choiceKey));
  if(failedChoice||!consent||!canInitializeConsentCategory('analytics',consent,version))return;
  const source=referral(referrer,hostname);
  const query=new URLSearchParams(search);
  const tags=normalizeAdvertisingAttribution({analyticsConsent:consent.analytics,marketingConsent:false,
    consentVersion:consent.version,consentRecordedAt:consent.recordedAt,
    utmCampaign:query.get('utm_campaign'),utmSource:query.get('utm_source'),utmMedium:query.get('utm_medium')});
  if(!tags?.utmCampaign)return {source,campaign:null};
  const bytes=new TextEncoder().encode(JSON.stringify([tags.utmSource,tags.utmMedium,tags.utmCampaign]));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return {source,campaign:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')};
}

export function qaCheckoutSignal(browser:StorageArea,windowTab:StorageArea,version:number){
  const consent=parseStoredConsent(browser.getItem(choiceKey));
  if(failedChoice||!consent||!canInitializeConsentCategory('analytics',consent,version))return;
  const prior=JSON.parse(browser.getItem(metrics)??'null');
  const trip=JSON.parse(windowTab.getItem(tab)??'null');
  if(prior?.version!==version||!Number.isFinite(prior.at)||Date.now()<prior.at||Date.now()-prior.at>=timeout||
    prior.visit!==trip?.visit||![prior.visitor,prior.visit,trip?.journey].every(valid))return;
  return {visitor:prior.visitor,visit:prior.visit,journey:trip.journey,version,analytics:true};
}

// Only the server can opt a fictional, unprivileged QA view into this hook.
// Do not read tracking storage, generate identifiers or send events until
// the device's current Analytics choice has been checked.
export function useBookingFunnel(version:number|null,initial:Venue|null){
  const seen=useRef(new Set<string>());
  const stopped=useRef(false);
  const checkout=useCallback(()=>{
    try{
      if(!version||stopped.current||navigator.webdriver||new URLSearchParams(location.search).has('guidedTraining'))return;
      return qaCheckoutSignal(localStorage,sessionStorage,version);
    }catch{return}
  },[version]);
  const send=useCallback(async (kind:Kind,venue:Venue|null,selection='')=>{
    if(!version||stopped.current)return;
    try{
      if(navigator.webdriver||new URLSearchParams(location.search).has('guidedTraining'))return;
      const payload=qaBookingEvent(localStorage,sessionStorage,seen.current,version,kind,venue,selection);
      if(!payload)return;
      const acquisition=kind==='site_view'?await landingSource(document.referrer,location.hostname,location.search,localStorage,version):undefined;
      if(kind==='site_view'&&(!acquisition||checkout()?.visit!==payload.visit))return;
      void fetch('/api/book/funnel',{method:'POST',headers:{'Content-Type':'application/json'},
        referrerPolicy:'no-referrer',cache:'no-store',body:JSON.stringify({...payload,acquisition})})
        .then(response=>{
          if(!response.ok){
            stopped.current=true;
            clearQaVisit();
          }
        }).catch(()=>{stopped.current=true;clearQaVisit()});
    }catch{clearQaVisit()}
  },[version,checkout]);

  useEffect(()=>{
    if(version===0)clearQaVisit();
    if(!version)return;
    function ready(){
      send('site_view',initial);
      send('journey_started',initial);
    }
    function changed(event:StorageEvent){
      if(event.key===choiceKey||event.key===null)ready();
    }
    ready();
    window.addEventListener('storage',changed);
    window.addEventListener(cookieConsentChangedEvent,ready);
    return ()=>{
      window.removeEventListener('storage',changed);
      window.removeEventListener(cookieConsentChangedEvent,ready);
    };
  },[initial,send,version]);
  return {send,checkout};
}
