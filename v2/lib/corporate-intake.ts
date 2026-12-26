import {bookingAddonCatalogue,validateNewCorporateAddonSelections} from '@/lib/bookingAddons';
import {normalizeCorporateDietaryQuantities,validateCorporateDietaryRequirements} from '@/lib/corporateDietaryRequirements';
import {barOptions,occasionOptions,type CorporatePreference} from './corporate-request';
import type {GuestDraft} from './guest-types';
import {expectInput,validDate} from './access';
import {db} from './db';

export const corporateExtras=bookingAddonCatalogue.map(item=>item.name+(item.price?' · R'+item.price:''));
export function corporateIntake(input:GuestDraft):CorporatePreference{
  const v=input.corporate;
  expectInput(v&&typeof v==='object'&&v.location===input.venue,'Confirm the location of your booking request.');
  expectInput(typeof input.callback==='boolean'&&typeof v.bar==='string'&&Object.hasOwn(barOptions,v.bar)&&
    Object.keys(v).every(key=>['location','alternativeDate','occasion','otherOccasion','dietary','other','extras','bar'].includes(key)),
    'Check your Corporate enquiry.');
  // The alternative date is an enquiry preference only. The selected show
  // remains the sole source of the preferred performance and availability.
  expectInput(typeof v.alternativeDate==='string'&&validDate(v.alternativeDate),'Alternative Event Date is required.');
  expectInput(occasionOptions.includes(v.occasion),'Occasion / Purpose is required.');
  expectInput(typeof v.otherOccasion==='string'&&v.otherOccasion.length<=2000&&
    !/[\u0000-\u001f\u007f]/.test(v.otherOccasion),'Check the Other Description.');
  if(v.occasion==='Other')expectInput(v.otherOccasion.trim(),'Other Description is required.');
  else expectInput(!v.otherOccasion.trim(),'Check the Other Description.');
  expectInput(Array.isArray(v.extras)&&v.extras.every(name=>corporateExtras.includes(name))&&
    v.extras.length===new Set(v.extras).size,'Check your Corporate Add-Ons.');
  expectInput(v.dietary&&typeof v.dietary==='object'&&!Array.isArray(v.dietary)&&Object.values(v.dietary).every(Number.isSafeInteger)&&
    typeof v.other==='string'&&v.other.length<=2000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v.other)&&
    (Object.hasOwn(v.dietary,'Other')||!v.other.trim()),'Check your dietary requirements.');
  let dietary:Record<string,number>;
  try{
    validateNewCorporateAddonSelections(v.extras);
    dietary=normalizeCorporateDietaryQuantities({
      dietaryRequirements:validateCorporateDietaryRequirements(Object.keys(v.dietary)),
      quantities:v.dietary,guestCount:input.guests,requireSelectedQuantities:true});
  }catch(error){expectInput(false,error instanceof Error?error.message:'Check your Corporate enquiry.');}
  expectInput(Object.keys(dietary).length===Object.keys(v.dietary).length,'Check your dietary requirements.');
  const rate=barOptions[v.bar];
  return {location:input.venue,bar:v.bar,barTotal:rate===null?null:rate*input.guests,
    alternativeDate:v.alternativeDate,occasion:v.occasion,otherOccasion:v.otherOccasion.trim(),
    dietary,other:v.other.trim(),extras:v.extras};
}

// Authenticated, loopback-only intake. Never derive an IP identity from untrusted headers.
export function limitCorporate(actor:string,email:string,phone:string){
  const limits=db().prepare(`SELECT count(*) FILTER(WHERE actor=? AND created>=datetime('now','-10 minutes')) actorCount,
    count(*) FILTER(WHERE lower(json_extract(enquiry,'$.customer.email'))=lower(?) AND json_extract(enquiry,'$.customer.phone')=?) contactCount
    FROM guest_orders WHERE booking_id IS NULL AND json_extract(summary,'$.kind')='corporate'
    AND created>=datetime('now','-1 hour')`).get(actor,email,phone);
  expectInput(Number(limits?.actorCount)<8&&Number(limits?.contactCount)<3,'Too many requests. Please try again later.',429);
}
