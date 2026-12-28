import {showWording} from './show-wording';
import {getBookingAddonCatalogue,getBookingAddonTotal,normalizeInternalBookingAddons} from '@/lib/bookingAddons';
import {dietaryAddonCutoffMessage,getDietaryAddonOrderingState,isRestrictedDietaryAddonId,
  validateDietaryAddonChange} from '@/lib/dietaryAddonOrdering';
import type {BookingAddon} from '@/lib/zingaraDemo';
import {expectInput,RequestError} from './access';
import {venues,type Venue} from './common';

type Performance={venue:Venue;date:string;time:string};
export type StaffExtraChoice={id:string;name:string;unit:number;unavailable:boolean};
const invalid='Review the selected add-ons.';
const stale='Review the saved booking add-ons and totals.';
const validQuantity=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=10000;
const currency=(value:unknown):value is number=>typeof value==='number'&&value>=0&&
  Number.isSafeInteger(Math.round(value*100))&&Math.round(value*100)/100===value;

// The release's internal catalogue is distinct from the public dietary menu.
// Standard orders never take Corporate Bar Tab, custom names or client prices.
export function staffExtraChoices({venue,date,time}:Performance):StaffExtraChoice[]{
  expectInput(Object.hasOwn(venues,venue),invalid);
  const {isOrderable}=getDietaryAddonOrderingState({date,time});
  return getBookingAddonCatalogue(venue).map(item=>({
    id:item.id,name:item.name,unit:Math.round((item.unitPrice??item.price)*100),
    unavailable:!isOrderable&&isRestrictedDietaryAddonId(item.id),
  }));
}

// Before replay, bind the exact quantities independently of today's prices or
// cutoff. A settled order must remain retrievable after its ordering window.
export function staffExtraInput(raw:unknown):Record<string,number>{
  if(raw===undefined)return {};
  expectInput(raw&&typeof raw==='object'&&!Array.isArray(raw)&&
    (Object.getPrototypeOf(raw)===Object.prototype||Object.getPrototypeOf(raw)===null),invalid);
  const entries=Object.entries(raw);
  expectInput(entries.every(([id,n])=>/^[a-z][a-z0-9-]*$/.test(id)&&validQuantity(n)),invalid);
  return Object.fromEntries(entries.sort(([a],[b])=>a<b?-1:a>b?1:0));
}

export function staffSaleExtras(show:Performance,raw:unknown){
  const qty=staffExtraInput(raw);
  const choices=staffExtraChoices(show).filter(item=>Object.hasOwn(qty,item.id));
  expectInput(choices.length===Object.keys(qty).length,invalid);
  expectInput(!choices.some(item=>item.unavailable),showWording(dietaryAddonCutoffMessage),409);
  let items:BookingAddon[];
  try{
    items=normalizeInternalBookingAddons(choices.map(({id})=>({id,quantity:qty[id]})),{
      location:show.venue,allowCustomPricing:false,allowCorporateBarTab:false,allowCorporateBarTabPricing:false,
    });
    validateDietaryAddonChange({date:show.date,time:show.time,requestedAddons:items});
  }catch(error){throw new RequestError(error instanceof Error?showWording(error.message):invalid,409)}
  const amount=Math.round(getBookingAddonTotal(items)*100);
  expectInput(Number.isSafeInteger(amount)&&amount===choices.reduce((total,c)=>total+c.unit*qty[c.id],0),invalid,409);
  return {items,amount};
}

// The caller binds the exact stored items to the immutable creation event.
// Reconcile the stored units, lines, order summary and paid allocation without
// repricing a historical purchase or reopening an expired ordering window.
export function verifyStaffExtras(saved:unknown,booked:unknown,summary:unknown,priced:unknown):BookingAddon[]{
  expectInput(Array.isArray(saved)&&currency(priced)&&Number.isSafeInteger(booked)&&
    booked===summary&&booked===Math.round(priced*100),stale,409);
  const seen=new Set<string>();
  let total=0;
  for(const item of saved){
    expectInput(item&&typeof item==='object'&&!Array.isArray(item)&&
      Object.keys(item).every(key=>['id','name','kind','pricingType','quantity','catalogueUnitPrice','unitPrice','price'].includes(key))&&
      typeof item.id==='string'&&item.id&&item.id!=='corporate-bar-tab'&&!seen.has(item.id)&&
      typeof item.name==='string'&&item.name.trim()&&item.kind==='catalogue'&&validQuantity(item.quantity)&&
      currency(item.price)&&currency(item.unitPrice)&&item.unitPrice===item.catalogueUnitPrice&&
      item.pricingType===(item.unitPrice>0?'priced':'operational')&&
      Math.round(item.price*100)===item.quantity*Math.round(item.unitPrice*100),stale,409);
    seen.add(item.id);
    total+=Math.round(item.price*100);
  }
  expectInput(total===booked,stale,409);
  return saved;
}
