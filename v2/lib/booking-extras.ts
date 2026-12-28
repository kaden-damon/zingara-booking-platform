import {showWording} from './show-wording';
import {getBookingAddonCatalogue,getBookingAddonTotal,normalizeInternalBookingAddons} from '@/lib/bookingAddons';
import {validateDietaryAddonChange} from '@/lib/dietaryAddonOrdering';
import type {BookingAddon} from '@/lib/zingaraDemo';
import {expectInput,RequestError,type Access} from './access';
import {atomic,audit,db} from './db';
import {assertBookingEditor,requiredHolder} from './booking-locks';
import {verifyTicketBooking} from './admission';
import {assertStaff} from './staff';
import {assertStaffAvailable} from './maintenance';
import {amendmentSource,installAmendments} from './amend';
import {amendmentDigest as digest,amendmentTerms,verifyAmendment} from './amend-proof';
import {captureDietaryChange} from './communications-dietary';
import type {Venue} from './common';

const invalid='Review the selected add-ons.';
const stale='The booking changed. Reopen the add-ons before continuing.';
export type ExtrasView={
  revision:string;amount:number;
  choices:{id:string;name:string;unit:number;quantity:number}[];
};

export function changeExtras(access:Access,value:unknown){
  expectInput(value&&typeof value==='object'&&!Array.isArray(value),invalid);
  const {ref,editor,lockId,action,guests,request,revision,quantities}=value as Record<string,unknown>;
  const save=action==='save';
  const keys=['ref','editor','lockId','action','guests',...(save?['request','revision','quantities']:[])];
  expectInput((save||action==='read')&&typeof ref==='string'&&/^ZNG-[A-Z0-9]{6}$/.test(ref)
    &&typeof guests==='number'&&Number.isSafeInteger(guests)&&Object.keys(value).every(k=>keys.includes(k)),invalid);
  const holder=requiredHolder(editor,lockId),{user}=access;
  assertStaff(user,'bookings:manage');
  return atomic(()=>{
    const store=db();
    const b=store.prepare(`SELECT b.id,s.venue FROM bookings b JOIN shows s ON s.id=b.show_id
      WHERE b.ref=? AND b.imported=0 AND b.archived=0 AND b.source='online'`).get(ref);
    expectInput(b,stale,404);
    assertStaffAvailable(user);
    assertStaff(user,'bookings:manage',String(b.venue));
    const id=Number(b.id);
    assertBookingEditor(user,ref,id,holder);
    const src=amendmentSource(id,guests);
    const {before,details}=src,items:BookingAddon[]=details.addons;
    const catalogue=getBookingAddonCatalogue(b.venue as Venue);
    const known=new Set(catalogue.map(a=>a.id));
    expectInput(items.every(a=>known.has(a.id))&&new Set(items.map(a=>a.id)).size===items.length,invalid,409);
    const choices=catalogue.map(a=>{
      const existing=items.find(x=>x.id===a.id);
      const unit=existing?existing.unitPrice??existing.price/(existing.quantity??1):a.unitPrice??a.price;
      return {id:a.id,name:existing?.name??a.name,unit:Math.round(unit*100),quantity:existing?existing.quantity??1:0};
    });
    const version=digest([user.id,holder.editor,src.b,src.receipts,src.tickets,choices]);
    if(!save)return {revision:version,amount:before.addons,choices} satisfies ExtrasView;
    expectInput(typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision)&&typeof request==='string'
      &&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request)
      &&quantities&&typeof quantities==='object'&&!Array.isArray(quantities)
      &&Object.entries(quantities).every(([key,n])=>known.has(key)&&Number.isSafeInteger(n)&&n>0&&n<=10000),invalid);
    const input=quantities as Record<string,number>;
    const requested=choices.filter(c=>Object.hasOwn(input,c.id)).map(c=>({id:c.id,quantity:input[c.id],unitPrice:c.unit/100}));
    const fingerprint=digest([user.id,ref,guests,holder.editor,revision,requested]);
    installAmendments();
    const prior=store.prepare('SELECT id,booking_id,fingerprint FROM booking_amendments WHERE request=?').get(request);
    if(prior){
      expectInput(prior.booking_id===id&&prior.fingerprint===fingerprint&&verifyAmendment(id)?.revision===prior.id,stale,409);
      return {ref,replay:true};
    }
    expectInput(revision===version,stale,409);
    expectInput(choices.some(c=>(input[c.id]??0)!==c.quantity),'Change a quantity before saving.');
    let selected:BookingAddon[];
    try{
      selected=normalizeInternalBookingAddons(requested,{allowCustomPricing:false,existingAddons:items,location:b.venue as Venue});
      validateDietaryAddonChange({date:String(src.b.date),time:String(src.b.time),existingAddons:items,requestedAddons:selected});
    }catch(error){throw new RequestError(error instanceof Error?showWording(error.message):invalid)}
    // The release RPC for a changed total rechecks the named staff identity.
    // A local role cannot replace that check, even with reconciliation access.
    expectInput(Math.round(getBookingAddonTotal(selected)*100)===before.addons,
      'Changing the amount requires authorised financial reconciliation.',403);
    const saved=JSON.stringify({...details,addons:selected,guestAmendment:request});
    const initial=JSON.stringify({...before,items});
    const after=JSON.stringify({...before,items:selected,
      terms:amendmentTerms(saved,String(src.b.summary),String(src.b.actor),String(src.b.fingerprint))});
    const proof=digest([id,user.id,request,fingerprint,initial,after]);
    const change=store.prepare('UPDATE bookings SET details=? WHERE id=? AND details=? AND status=?')
      .run(saved,id,src.b.details,'confirmed');
    expectInput(change.changes===1,stale,409);
    const show=Number(src.b.show_id);
    audit(user.id,'booking.addons-updated',ref,{show,request,proof});
    const event=Number(store.prepare('SELECT last_insert_rowid() id').get()!.id);
    store.prepare(`INSERT INTO booking_amendments(booking_id,request,fingerprint,actor,event,before_state,after_state)
      VALUES(?,?,?,?,?,?,?)`).run(id,request,fingerprint,user.id,event,initial,after);
    verifyTicketBooking(ref,show,{allowPendingAmendment:true});
    captureDietaryChange(id,event,items);
    assertBookingEditor(user,ref,id,holder);
    return {ref,replay:false};
  },access.check);
}
