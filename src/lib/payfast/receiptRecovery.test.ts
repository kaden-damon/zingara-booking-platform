import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { recoverPayFastItnReceipt } from "./receiptRecovery";
import type { StaffProfileRow } from "@/lib/supabase/serverAdmin";

const receiptId="11111111-1111-4111-8111-111111111111";
const raw="merchant_id=fixture&m_payment_id=ZNG-FIXTURE&pf_payment_id=fixture-provider&amount_gross=560&signature=fixture";
function fixture(venue="cape-town") {
  const calls={queries:0,audits:0,handled:0};
  const receipt={id:receiptId,receipt_hash:createHash("sha256").update(raw).digest("hex"),request_ip:"127.0.0.1",merchant_payment_id:"ZNG-FIXTURE",provider_transaction_id:"fixture-provider",evidence:{recoveryPayload:raw},processing_status:"retryable_failure"};
  const profile:StaffProfileRow={id:"fixture-staff",user_id:"fixture-user",full_name:"Fixture Staff",email:"fixture@example.invalid",role_id:"fixture-role",active:true,venue_scope:[venue],roles:{name:"Box Office Manager",role_permissions:[{permissions:{key:"bookings:reconcile"}}]}};
  const client={from(table:string){calls.queries++;return{
    select(){return this;},eq(){return this;},
    async maybeSingle(){return{data:table==="payfast_itn_receipts"?receipt:table==="bookings"?{id:"booking",show_id:"show"}:{venue},error:null};},
    async insert(){assert.equal(table,"audit_events");calls.audits++;return{error:null};},
  };}};
  const handler=async(request:Request)=>{calls.handled++;assert.equal(await request.text(),raw);return Response.json({ok:true});};
  return{calls,receipt,profile,client,handler};
}
for(const venue of ["cape-town","johannesburg"]){
  test(venue+" recovery binds reconciliation authority, active identity and venue before any processing",async()=>{
    const f=fixture(venue);
    const response=await recoverPayFastItnReceipt(f.client as never,receiptId,f.profile,{id:"fixture-user"},f.handler);
    assert.equal(response.status,200);assert.equal(f.calls.handled,1);assert.equal(f.calls.audits,1);
  });
  test(venue+" recovery rejects out-of-scope staff without audit or payment/ticket processing",async()=>{
    const f=fixture(venue);f.profile.venue_scope=[venue==="cape-town"?"johannesburg":"cape-town"];
    const response=await recoverPayFastItnReceipt(f.client as never,receiptId,f.profile,{id:"fixture-user"},f.handler);
    assert.equal(response.status,403);assert.equal(f.calls.handled,0);assert.equal(f.calls.audits,0);
  });
}
test("recovery denies inactive, mismatched or non-reconciliation identities before reading evidence",async()=>{
  for(const mode of ["inactive","different-user","no-reconcile"]){
    const f=fixture();
    if(mode==="inactive")f.profile.active=false;
    if(mode==="different-user")f.profile.user_id="other";
    if(mode==="no-reconcile")f.profile.roles={name:"Box Office Staff",role_permissions:[{permissions:{key:"bookings:manage"}}]};
    const response=await recoverPayFastItnReceipt(f.client as never,receiptId,f.profile,{id:"fixture-user"},f.handler);
    assert.equal(response.status,403);assert.equal(f.calls.queries,0);assert.equal(f.calls.handled,0);
  }
});
test("recovery rejects changed payload and receipt identity, and skips already processed evidence",async()=>{
  for(const mode of ["hash","identity","processed"]){
    const f=fixture();
    if(mode==="hash")f.receipt.receipt_hash="changed";
    if(mode==="identity")f.receipt.provider_transaction_id="different";
    if(mode==="processed")f.receipt.processing_status="processed";
    const response=await recoverPayFastItnReceipt(f.client as never,receiptId,f.profile,{id:"fixture-user"},f.handler);
    assert.equal(response.status,mode==="processed"?200:409);
    assert.equal(f.calls.handled,0);assert.equal(f.calls.audits,0);
  }
});
