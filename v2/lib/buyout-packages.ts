import {randomUUID} from 'node:crypto';
import {calculateCorporateBuyoutCommercials,validateCorporateBuyoutGuestTerms,type CorporateBuyoutPackage} from '@/lib/corporateBuyouts';
import {expectInput} from './access';
import {db} from './db';
import {exists,changed,type Terms} from './corporate-proof';
import type {Venue} from './common';

// 20261007220000 and 20261106160000. These are the released SQL defaults.
// A venue version supersedes the shared default for future agreements only.
function released(code:string,displayName:string,baseAmount:number,gratuityAmount:number,vatAmount:number,totalAmount:number,
  inclusions:string[],exclusions:string[]=[]):CorporateBuyoutPackage{
  return {id:'all-'+code+'-1',code,displayName,baseAmount,gratuityAmount,vatAmount,totalAmount,inclusions,exclusions,
    description:inclusions.join(' · '),currency:'ZAR',active:true,venueKey:'all',version:1,includedGuestCount:400,
    maximumGuestCount:null,additionalGuestRate:null,quoteValidityHours:null,dateHoldHours:null,paymentDueHours:null};
}
const defaults=[
  released('private-salon','The Private Salon',590000,73750,88500,752250,
    ['Exclusivity of event','Welcome Zingara drink on arrival, alcoholic or non-alcoholic','Multi-course dinner and show',
      '12.5% gratuity','Branding','Separate bar allocation/spend','12.5% gratuity on the final drinks bill'],['Wines and water']),
  released('speakeasy','The Speakeasy',655600,81950,98340,835890,
    ['All applicable Private Salon inclusions','MC for speeches','Approximately 30 minutes for an agreed client programme such as awards or speeches',
      'Earlier tent access from 17:00 where agreed']),
  released('grand-society','The Grand Society',742500,92812.50,111375,946687.50,
    ['Exclusivity of event and venue','Welcome Zingara drink','Multi-course dinner and show','Four bottles of wine/water per table of 8',
      '12.5% gratuity','Branding','MC','Approximately 30 minutes for an agreed client programme such as awards or speeches','Earlier tent access where agreed']),
];

export function packagesFor(venue:Venue):CorporateBuyoutPackage[]{
  const rows=exists('corporate_packages')?db().prepare(`SELECT p.terms,p.code FROM corporate_packages p WHERE venue=?
    AND version=(SELECT max(version) FROM corporate_packages WHERE venue=p.venue AND code=p.code)`).all(venue):[];
  return defaults.map(item=>{
    const row=rows.find(r=>r.code===item.code);
    return row?JSON.parse(String(row.terms)):structuredClone(item);
  });
}

export const cents=(n:number)=>Math.round(n*100);
export function amount(value:unknown){
  expectInput(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=999999999999,
    'Check the amount. Use rands and cents.');
  return value;
}
export function revisePackage(venue:Venue,body:Record<string,unknown>){
  const {displayName,description}=body;
  const prior=packagesFor(venue).find(p=>p.id===body.package);
  expectInput(prior,changed,409);
  const price=amount(body.total);
  expectInput(price>0&&typeof displayName==='string'&&displayName.trim()&&displayName.length<=120&&
    typeof description==='string'&&description.length<=1000,'Complete the Buyout package name and price.');
  const agreed=calculateCorporateBuyoutCommercials({guestCount:1,package:prior,customAgreedTotalAmount:price/100});
  expectInput(agreed.baseAmount>0&&agreed.vatAmount>=0&&cents(agreed.totalAmount)===price,'Review the package price.');
  const current:CorporateBuyoutPackage={...prior,id:randomUUID(),venueKey:venue,version:prior.venueKey==='all'?1:prior.version+1,
    displayName:displayName.trim(),description:description.trim(),totalAmount:agreed.totalAmount,
    baseAmount:agreed.baseAmount,gratuityAmount:agreed.gratuityAmount,vatAmount:agreed.vatAmount};
  db().prepare('INSERT INTO corporate_packages VALUES(?,?,?,?,?)')
    .run(current.id,venue,current.code,current.version,JSON.stringify(current));
  return {prior,current};
}

export function buyoutTerms(venue:Venue,body:Record<string,unknown>,now:number){
  const pkg=packagesFor(venue).find(p=>p.id===body.package);
  expectInput(pkg,changed,409);
  const {expected,final}=body;
  expectInput(typeof expected==='number'&&Number.isSafeInteger(expected)&&expected>0&&
    (final===null||(typeof final==='number'&&Number.isSafeInteger(final)&&final>0)),'Enter a valid guest count.');
  const guests=final??expected;
  const problem=validateCorporateBuyoutGuestTerms({...pkg,guestCount:guests});
  expectInput(!problem,problem||changed);
  const agreed=body.agreed===null?cents(pkg.totalAmount):amount(body.agreed);
  expectInput(agreed>0,'Enter a valid agreed Buyout total.');
  const result=calculateCorporateBuyoutCommercials({package:pkg,guestCount:guests,
    additionalGuestRate:pkg.additionalGuestRate,customAgreedTotalAmount:agreed/100});
  const deadline=(hours:number|null)=>hours?new Date(now+hours*3600000).toISOString():null;
  const buyout:Terms['buyout']={package:pkg,agreed,expected,final,base:cents(result.baseAmount),vat:cents(result.vatAmount),
    additional:cents(result.additionalGuestAmount),holdUntil:deadline(pkg.dateHoldHours),
    quoteValidUntil:deadline(pkg.quoteValidityHours),paymentDueAt:deadline(pkg.paymentDueHours)};
  const total=amount(cents(result.totalAmount)),gratuity=cents(result.gratuityAmount);
  const ticket=buyout.base+buyout.vat+buyout.additional;
  expectInput(buyout.base>0&&buyout.vat>=0&&ticket+gratuity===total,'Review the agreed package total.');
  return {guests,buyout,gratuity,ticket,total};
}
