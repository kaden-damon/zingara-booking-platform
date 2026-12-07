import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadMonthlyGuestReviewReport, loadMonthlyReviewDetail } from "./reviewAnalyticsServer";

const show = { id:"nov",date:"2026-11-30",time:"18:00",name:"November show",venue:"cape-town" };
const review = (id:string,showValue=show,submitted="2026-12-02T10:00:00Z") => ({id,invitation_id:id,booking_id:id,show_id:showValue.id,venue:showValue.venue,public_display_name:"Guest",rating:5,ambience_rating:null,food_rating:4,service_rating:5,value_rating:null,contact_requested:false,publication_consent:false,moderation_status:"needs_review",submitted_at:submitted,unpublished_at:null,featured:false,verified_guest:false,review_text:"Amazing show and delicious food.",booking:{booking_reference:"ZNG-"+id},invitation:{invitation_type:"automated_verified"},show:showValue});
const communication = (id:string,showValue=show,sent="2026-12-01T08:00:00Z") => ({id,booking_id:id,show_id:showValue.id,type:"post_show_review",status:"sent",sent_at:sent,booking:{booking_reference:"ZNG-"+id},show:showValue});
function fixture(tables: Record<string, unknown[]>) {
  const calls: string[]=[];
  const client = { from(table:string) {
    const filters:Array<(r:Record<string,unknown>)=>boolean>=[];
    let from=0,to=999;
    const value=(r:Record<string,unknown>,key:string)=>key.split(".").reduce<unknown>((v,k)=>(v as Record<string,unknown>)?.[k],r);
    const compare=(a:unknown,b:unknown)=>String(a).includes("T") && String(b).includes("T") ? Date.parse(String(a))-Date.parse(String(b)) : String(a).localeCompare(String(b));
    const q={select(){return q;},eq(k:string,v:unknown){filters.push(r=>value(r,k)===v);return q;},in(k:string,v:unknown[]){filters.push(r=>v.includes(value(r,k)));return q;},gte(k:string,v:string){filters.push(r=>compare(value(r,k),v)>=0);return q;},lt(k:string,v:string){filters.push(r=>compare(value(r,k),v)<0);return q;},lte(k:string,v:string){filters.push(r=>compare(value(r,k),v)<=0);return q;},order(){return q;},range(a:number,b:number){from=a;to=b;return q;},then(resolve:(r:unknown)=>void){calls.push(table);assert.ok(tables[table],"Unexpected query: "+table);resolve({data:(tables[table] as Record<string,unknown>[]).filter(r=>filters.every(f=>f(r))).slice(from,to+1),error:null});}};
    return q;
  }} as unknown as SupabaseClient;
  return {client,calls};
}
const now=new Date("2026-12-07T12:00:00Z");

test("database date basis, feedback, response cohorts and venue permissions remain aligned",async()=>{
 const december={...show,id:"dec",date:"2026-12-01",venue:"johannesburg"};
 const tables={guest_reviews:[review("late"),review("december",december)],communications:[communication("late"),communication("no-response"),communication("duplicate"),communication("december",december)],shows:[show,december]};
 tables.communications[2].booking_id="late";
 const f=fixture(tables);
 const perf=await loadMonthlyGuestReviewReport(f.client,["all"],"2026-11","all",now);
 assert.equal(perf.total,1);assert.equal(perf.invitedBookings,2);assert.equal(perf.responseRate,0.5);assert.deepEqual(f.calls,["guest_reviews","communications"]);
 const subNov=await loadMonthlyGuestReviewReport(f.client,["all"],"2026-11","all",now,{basis:"submission"});assert.equal(subNov.total,0);assert.equal(subNov.invitedBookings,0);
 const subDec=await loadMonthlyGuestReviewReport(f.client,["all"],"2026-12","all",now,{basis:"submission"});assert.equal(subDec.total,2);assert.equal(subDec.invitedBookings,3);assert.equal(subDec.responseRate,2/3);
 const detail=await loadMonthlyReviewDetail(f.client,["all"],"2026-11","all","feedback",1,now);
 assert.equal(detail.section,"feedback");if(detail.section==="feedback"){assert.equal(detail.total,perf.total);assert.equal(detail.recent[0].performanceDate,"2026-11-30");}
 const restricted=await loadMonthlyGuestReviewReport(f.client,["cape-town"],"2026-12","all",now,{basis:"submission"});assert.equal(restricted.total,1);assert.equal(restricted.invitedBookings,2);
 await assert.rejects(()=>loadMonthlyGuestReviewReport(f.client,["cape-town"],"2026-11","johannesburg",now),/FORBIDDEN/);
 const filtered=await loadMonthlyGuestReviewReport(f.client,["all"],"2026-11","all",now,{category:"food",stars:[1]});assert.equal(filtered.total,0);assert.equal(filtered.invitedBookings,2);assert.equal(filtered.responseRate,0);
});

test("batched cohorts include nonresponders and more than one database page without extra history reads",async()=>{
 const f=fixture({guest_reviews:Array.from({length:2005},(_,i)=>review(String(i))),communications:Array.from({length:2010},(_,i)=>communication(String(i)))});
 const r=await loadMonthlyGuestReviewReport(f.client,["all"],"2026-11","all",now);
 assert.equal(r.total,2005);assert.equal(r.invitedBookings,2010);assert.equal(r.responseRate,2005/2010);assert.equal(f.calls.length,6);
 assert.ok(f.calls.every(t=>t==="guest_reviews"||t==="communications"));
});
