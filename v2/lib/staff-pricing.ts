import {expectInput} from './access';
import {settings} from './availability';
import type {Actor,Venue,Zone} from './common';
import {temporaryChoices} from './floor-checkout';
import {assertStaff,staffAuthority} from './staff';

type Show={id:number;venue:Venue;sections:{zone:Zone;operational:number;remaining:number}[]};
export type StaffPrice={key:string;source:'temporary-table'|'friends-family';price:number;
  table?:ReturnType<typeof temporaryChoices>[number]};

export function staffPrices(actor:Actor,show:Show){
  assertStaff(actor,'bookings:manage',show.venue);
  const choices:StaffPrice[]=[];
  const role=staffAuthority(actor)?.role;
  if(role==='box-office-manager'||role==='super-admin'){
    const config=settings().operationalSettings.friendsAndFamily[show.venue];
    const price=Math.round(config.ratePerPerson*100);
    if(config.enabled===true&&Number.isSafeInteger(price)&&price>0&&price/100===config.ratePerPerson)
      choices.push({key:'friends-family',source:'friends-family',price});
  }
  for(const table of temporaryChoices(show.id)){
    if(!table.price||table.price<=0||!Number.isSafeInteger(table.price)||!show.sections.some(s=>s.zone===table.zone))continue;
    choices.push({key:table.id+'.'+table.version,source:'temporary-table',price:table.price,table});
  }
  return choices;
}

export function resolveStaffPrice(actor:Actor,show:Show,key:unknown,allocations:unknown,guests:number,promo:unknown){
  if(key===undefined)return;
  const unavailable='Review the current staff price and table before continuing.';
  expectInput(typeof key==='string'&&key.length>0&&key.length<=160&&Array.isArray(allocations)&&
    allocations.length===1&&allocations[0]?.paidPax===guests&&allocations[0].complimentaryPax===0,unavailable);
  const rate=staffPrices(actor,show).find(choice=>choice.key===key);
  expectInput(rate,unavailable,key==='friends-family'?403:409);
  if(rate.table){
    expectInput(rate.table.zone===allocations[0].zoneId&&rate.table.capacity>=guests,unavailable,409);
  }else expectInput(!promo,'Friends & Family pricing cannot be combined with temporary-table or promo pricing.',409);
  return rate;
}
