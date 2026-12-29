import {money,showDate,venues,zones,type Performance,type Offer,type Zone} from './common';
import {fits} from './guest-types';
import {offerSignal} from '../app/availability-signal';

export const tentChannel='zingara.tent.v1';

// Both Guest surfaces read the same resolved Show. Only display text, a
// per-person amount in cents and a decision leave the booking component.
export function seatingOption(show:Performance,offer:Offer,guests:number) {
  const signal=offerSignal(show,offer);
  const priced=Number.isSafeInteger(offer.price)&&offer.price>0;
  const allowed=priced&&Number.isSafeInteger(guests)&&guests>0&&fits(show,offer.zone,guests);
  const availability=signal==='sold-out'?'Sold out':signal==='unavailable'||!priced?'Unavailable':
    offer.min+'–'+offer.max+' guests · '+offer.remaining+' available';
  const reason=allowed?'':signal==='sold-out'?'Sold out':!priced||!offer.open?'Unavailable':
    guests===2&&show.twoLimit?'Bookings for two are full':'Unavailable for your group';
  return {reason,zone:offer.zone,price:priced?money(offer.price):'—',cents:priced?offer.price:null,availability,allowed,
    signal:allowed||signal==='sold-out'?signal:'unavailable'};
}

export function tentContext(show:Performance,guests:number,selected:Zone|'') {
  const offers=show.offers.map(offer=>seatingOption(show,offer,guests));
  return {
    showId:show.id,venue:show.venue,date:show.date,time:show.time,guests,currency:'ZAR',
    label:[venues[show.venue],showDate(show.date),show.time.slice(0,5),guests+(guests===1?' guest':' guests')].join(' · '),
    selected:offers.some(o=>o.allowed&&o.zone===selected)?selected:'',
    offers,
  };
}

export type TentContext=ReturnType<typeof tentContext>;

// The caller has already matched the sender window and exact origin.
// Treat every reply as untrusted. No returned count, rate or seat is accepted.
export function tentReply(value:unknown,session:string,context:TentContext) {
  if(!value||typeof value!=='object')return;
  const msg=value as Record<string,unknown>;
  if(msg.channel!==tentChannel||msg.session!==session||!session)return;
  if(msg.type==='cancel'||msg.type==='presented'||msg.type==='error')return {type:msg.type};
  if(msg.type!=='select'||typeof msg.zone!=='string'||!Object.hasOwn(zones,msg.zone)||
     Object.keys(msg).some(key=>!['channel','session','type','zone'].includes(key)))return;
  const offer=context.offers.find(o=>o.zone===msg.zone);
  if(offer?.allowed)return {type:'select',zone:offer.zone} as const;
}
