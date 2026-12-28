import {defaultCookieConsentConfig,normalizeCookieConsentConfig,validateCookieConsentConfig,getChangedCookieConsentFields} from '@/lib/cookieConsentConfig';
import {type Access,expectInput} from './access';
import {requireGrantOwner} from './scam-access';
import {db,atomic,audit} from './db';

export function cookiePrivacy(){
  const current=db().prepare(`SELECT id,json_extract(data,'$.config') config FROM events
    WHERE action='settings.cookie-privacy' AND target='cookie_privacy' ORDER BY id DESC LIMIT 1`).get();
  const config=normalizeCookieConsentConfig(current?JSON.parse(String(current.config)):undefined);
  // Keep customised copy, consent versions and all recorded choices intact.
  const defaults={
    bannerHeading:'Your privacy matters',
    bannerDescription:'We use essential cookies for secure bookings and optional cookies to improve your experience.',
    acceptAllLabel:'Accept all',essentialOnlyLabel:'Essential only',
    marketingDescription:'Allows Google Ads and Meta Pixel to measure advertising effectiveness and booking journeys.'
  };
  for(const key of Object.keys(defaults) as (keyof typeof defaults)[]){
    if(config[key]===defaultCookieConsentConfig[key])config[key]=defaults[key];
  }
  return {revision:Number(current?.id??0),config};
}
export function savePrivacy(access:Access,input:Record<string,unknown>){
  requireGrantOwner(access.user);
  const error=validateCookieConsentConfig(input.config);
  expectInput(!error,error??'Check the configuration.');
  return atomic(()=>{
    const {revision,config:previous}=cookiePrivacy();
    expectInput(revision===input.revision,'Preferences changed. Refresh and review the current settings.',409);
    const config=normalizeCookieConsentConfig(input.config);
    expectInput(config.consentVersion===previous.consentVersion&&typeof input.reset==='boolean','Check the consent version.');
    if(input.reset)config.consentVersion++;
    const fields=getChangedCookieConsentFields(previous,config);
    if(fields.length)audit(access.user.id,'settings.cookie-privacy','cookie_privacy',{fields,config});
    return cookiePrivacy();
  },access.checkFresh);
}
