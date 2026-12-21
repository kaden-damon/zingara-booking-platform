/* eslint-disable @typescript-eslint/no-require-imports -- Isolated handler tests use the existing TypeScript compiler without loading live integrations. */
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),assert=require('node:assert/strict'),crypto=require('node:crypto'),test=require('node:test');
function compile(file,resolve,extra={}){
  const fixtureModule={exports:{}},js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{module:fixtureModule,exports:fixtureModule.exports,require:resolve,Request,Response,URLSearchParams,Buffer,Date,console:{info(){},error(){}},...extra},{filename:file});
  return fixtureModule.exports;
}
const fee=compile('src/lib/payfast/transactionFee.ts',require);
const signer=compile('src/lib/payfast/signature.ts',require);
const locations=compile('src/lib/staffLocations.ts',require);
async function scenario(signedWith,currentPass,mode='valid',venue='cape-town'){
  let serverChecks=0,coreCalls=0,deferred=0,ticketCreations=0,newPayments=0,ticketInsertAttempts=0,recoveryAudits=0;
  const ticketFailure=mode.includes('ticket-failure-once');
  const now=Date.now();
  const transitionValues={PAYFAST_PASSPHRASE:'fixture-old',PAYFAST_CURRENT_PASSPHRASE:'fixture-new',PAYFAST_ROTATION_CUTOFF_AT:new Date(now-60000).toISOString(),PAYFAST_PREVIOUS_PASSPHRASE_EXPIRES_AT:new Date(now+(mode==='expired-transition'?-1000:600000)).toISOString()};
  const transitionEnv=['no-transition','recover-old'].includes(mode)?{}:transitionValues;
  const transition=compile('src/lib/payfast/credentialTransition.ts',require,{process:{env:transitionEnv}});
  const receipts=new Map(),paymentId='11111111-1111-4111-8111-111111111111',bookingId='22222222-2222-4222-8222-222222222222';
  const meta={reference:'ZNG-FIXTURE',showId:venue,totalPrice:550,amountPaid:0,balanceDue:550,partySize:1,ticketCode:'FIXTURE-TICKET',paymentOption:'full'};
  const booking={id:bookingId,customer_id:'fixture-customer',show_id:'fixture-show',booking_reference:meta.reference,booking_status:'pending_payment',payment_status:'pending_payment',amount_paid:0,total_amount:550,balance_outstanding:550,notes:'__zingara_booking_meta__:'+JSON.stringify(meta),archived_at:null};
  const payment={id:paymentId,booking_id:bookingId,created_at:new Date(now+(mode==='post-cutoff-attempt'?0:-120000)).toISOString(),amount:550,provider_gross_amount:560,transaction_fee_amount:10,provider_transaction_id:null,payment_status:'pending_payment'};
  const ticket={id:'fixture-ticket',ticket_code:'FIXTURE-TICKET',qr_payload:'fixture-qr'};
  const client={
    from(table){const filters={};return{
      select(){return this;},eq(k,v){filters[k]=v;return this;},is(k,v){filters[k]=v;return this;},lte(){return this;},order(){return this;},limit(){return this;},
      insert(){if(table==='audit_events'){recoveryAudits++;return this;}if(table!=='tickets')throw Error('Unexpected fixture write');ticketInsertAttempts++;if(!ticketFailure||ticketInsertAttempts>1)ticketCreations++;return this;},
      async maybeSingle(){
        if(table==='bookings')return {data:booking,error:null};
        if(table==='shows')return {data:{venue},error:null};
        if(table==='payfast_itn_receipts'){const r=[...receipts.values()].find(r=>r.id===filters.id);return{data:r?{id:r.id,processing_status:r.processing_status,receipt_hash:r.evidence.p_receipt_hash,request_ip:r.evidence.p_request_ip,merchant_payment_id:r.evidence.p_merchant_payment_id,provider_transaction_id:r.evidence.p_provider_transaction_id,evidence:r.evidence.p_evidence}:null,error:null};}
        if(table==='payments'){
          if(filters.provider_transaction_id && filters.provider_transaction_id!==payment.provider_transaction_id)return {data:null,error:null};
          return {data:payment,error:null};
        }
        if(table==='tickets')return ticketFailure&&ticketInsertAttempts===1?{data:null,error:{code:'08006',message:'Fixture ticket service unavailable'}}:{data:ticket,error:null};
        throw Error('Unexpected fixture query '+table);
      },
      then(resolve,reject){const candidates=mode==='legacy-ambiguous'?[payment,{...payment,id:'other'}]:[payment];return Promise.resolve({data:table==='payments'?candidates.filter(p=>Object.entries(filters).every(([k,v])=>p[k]===v)):table==='tickets'&&ticketCreations?[ticket]:[],error:null}).then(resolve,reject);}
    };},
    async rpc(name,p){
      if(name==='record_payfast_itn_receipt'){
        if(!receipts.has(p.p_receipt_hash))receipts.set(p.p_receipt_hash,{id:'33333333-3333-4333-8333-'+String(receipts.size+1).padStart(12,'0'),processing_status:'received',evidence:p});
        return {data:{...receipts.get(p.p_receipt_hash)},error:null};
      }
      if(name==='mark_payfast_itn_receipt'){
        const receipt=[...receipts.values()].find(r=>r.id===p.p_receipt_id);Object.assign(receipt,{processing_status:p.p_processing_status,failure:p.p_failure_code});return {data:null,error:null};
      }
      if(name==='ensure_booking_lifecycle_event_once')return {data:'fixture-lifecycle',error:null};
      if(name==='confirm_payfast_payment_core_v2'){
        coreCalls++;
        if(payment.provider_transaction_id)return {data:{status:'already_confirmed',payment_id:paymentId,booking_id:bookingId,was_confirmed:true,restoration_status:'active'},error:null};
        newPayments++;
        Object.assign(payment,{provider_transaction_id:p.p_provider_transaction_id,payment_status:p.p_payment_status,processed_at:new Date().toISOString()});
        Object.assign(booking,{notes:p.p_booking_notes,amount_paid:p.p_amount_paid,balance_outstanding:p.p_balance_outstanding,payment_status:p.p_payment_status,booking_status:'confirmed'});
        return {data:{status:'processed',payment_id:paymentId,booking_id:bookingId,restoration_status:'active'},error:null};
      }
      throw Error('Unexpected fixture RPC '+name);
    }
  };
  const helper=compile('src/lib/payfast/itn.ts',name=>name==='node:dns/promises'?{lookup:async()=>[{address:'127.0.0.1'}]}:name==='./signature'?signer:require(name),{fetch:async()=>{serverChecks++;if(mode==='provider-unavailable')return new Response('Unavailable',{status:503});return new Response(mode==='provider-invalid'?'INVALID':'VALID');}});
  const route=compile('src/app/api/payfast/itn/route.ts',name=>{
    if(name==='node:crypto')return crypto;
    if(name==='next/server')return {after:()=>{deferred++;}};
    if(name.endsWith('/payfast/itn'))return helper;
    if(name.endsWith('/credentialTransition'))return transition;
    if(name.endsWith('/payfast/config'))return {getPayFastConfig:()=>({configured:true,merchantId:'fixture-merchant',passphrase:currentPass,validateUrl:'https://fixture.invalid'})};
    if(name.endsWith('/serverAdmin'))return {getServiceClient:()=>client};
    if(name.endsWith('/transactionFee'))return fee;
    if(name.endsWith('/zingaraDemo'))return {getTicketUrl:reference=>'https://fixture.invalid/tickets/'+reference};
    if(name.endsWith('/platformTelemetry'))return {recordPlatformEventBestEffort(){}};
    return new Proxy({},{get:(_,key)=>()=>{throw Error('Unexpected downstream '+String(key));}});
  });
  const recovery=compile('src/lib/payfast/receiptRecovery.ts',name=>{
    if(name.endsWith('/credentialTransition'))return transition;
    if(name.endsWith('/staffLocations'))return locations;
    if(name.endsWith('/zingaraDemo'))return {normalizeShowLocation:value=>value};
    if(name.endsWith('/serverAdmin'))return {getRolePermissions:role=>role.role_permissions.map(p=>p.permissions.key)};
    throw Error('Unexpected recovery import '+name);
  });
  const profile={id:'fixture-staff',user_id:'fixture-user',active:true,full_name:'Fixture Staff',venue_scope:[venue],roles:{name:'Box Office Manager',role_permissions:[{permissions:{key:'bookings:reconcile'}}]}};
  const fields=[['merchant_id',mode==='wrong-merchant'?'other':'fixture-merchant'],['m_payment_id',meta.reference],['pf_payment_id','FIXTURE-PF-1'],['payment_status','COMPLETE'],['amount_gross',mode==='wrong-amount'?'561.00':'560.00'],['amount_fee','-10.00'],['amount_net','550.00'],...(mode.startsWith('legacy')?[]:[['custom_str3',paymentId]])];
  const param=helper.createPayFastItnParamString(fields);
  const signature=crypto.createHash('md5').update(param+'&passphrase='+encodeURIComponent(signedWith)).digest('hex');
  const body=new URLSearchParams([...fields,['signature',signature]]).toString();
  const send=()=>route.POST(new Request('http://fixture.invalid/api/payfast/itn',{method:'POST',headers:{'x-forwarded-for':mode==='wrong-source'?'192.0.2.1':'127.0.0.1'},body}));
  const first=await send(),payload=await first.json();
  const accepted=['valid','legacy','duplicate-variant'].includes(mode)&&(signedWith===currentPass||signedWith==='fixture-old');
  assert.equal(receipts.size,1);
  assert.equal(booking.amount_paid,accepted||ticketFailure?550:0);
  assert.equal(coreCalls,accepted||ticketFailure?1:0);
  if(accepted){assert.equal(first.status,200);assert.equal(payload.ok,true);assert.equal(ticketCreations,1);const duplicate=await send();assert.equal((await duplicate.json()).duplicate,true);assert.equal(coreCalls,1);assert.equal(ticketCreations,1);}
  else{assert.equal(first.status,['wrong-merchant','wrong-source','wrong-amount'].includes(mode)?200:503);assert.equal(payload.ok,false);assert.equal(ticketCreations,0);}
  const receipt=[...receipts.values()][0];
  assert.equal(receipt.processing_status,accepted?'processed':['wrong-merchant','wrong-source','wrong-amount'].includes(mode)?'rejected':'retryable_failure');
  assert.equal(receipt.evidence.p_evidence.recoveryPayload,body);
  if(mode==='duplicate-variant'){
    const alternate=[...fields,['item_name','notification retry']];
    const alternateSignature=crypto.createHash('md5').update(helper.createPayFastItnParamString(alternate)+'&passphrase='+signer.encodePayFastValue(currentPass)).digest('hex');
    const alternateBody=new URLSearchParams([...alternate,['signature',alternateSignature]]).toString();
    const result=await route.POST(new Request('http://fixture.invalid/api/payfast/itn',{method:'POST',headers:{'x-forwarded-for':'127.0.0.1'},body:alternateBody}));
    assert.equal((await result.json()).ok,true);assert.equal(newPayments,1);assert.equal(ticketCreations,1);assert.equal(booking.amount_paid,550);
  }
  if(mode==='recover'||mode==='recover-old'){
    Object.assign(transitionEnv,transitionValues);
    if(mode==='recover')currentPass=signedWith;
    assert.equal((await (await recovery.recoverPayFastItnReceipt(client,receipt.id,profile,{id:'fixture-user'},route.POST)).json()).ok,true);
    assert.equal(recoveryAudits,1);
    assert.equal(booking.amount_paid,550);assert.equal(ticketCreations,1);assert.equal(coreCalls,1);
    assert.equal((await (await send()).json()).duplicate,true);assert.equal(coreCalls,1);
  }
  if(ticketFailure){
    assert.equal((await (await recovery.recoverPayFastItnReceipt(client,receipt.id,profile,{id:'fixture-user'},route.POST)).json()).ok,true);
    assert.equal(recoveryAudits,1);
    assert.equal(newPayments,1);assert.equal(ticketCreations,1);assert.equal(booking.amount_paid,550);
    assert.equal((await (await send()).json()).duplicate,true);assert.equal(newPayments,1);assert.equal(ticketCreations,1);
  }
  return {signedWith,currentPass,mode,status:first.status,receiptStatus:receipt.processing_status,coreCalls,serverChecks,deferredNotExecuted:deferred,paid:booking.amount_paid};
}
for(const venue of ['cape-town','johannesburg']){
  for(const signed of ['fixture-old','fixture-new'])test(venue+' validates '+signed+' and issues one ticket',()=>scenario(signed,'fixture-new','valid',venue));
  test(venue+' validates one unique legacy pre-cutover attempt',()=>scenario('fixture-old','fixture-new','legacy',venue));
  test(venue+' quarantines ambiguous legacy attempts even with equal amounts',()=>scenario('fixture-old','fixture-new','legacy-ambiguous',venue));
  for(const mode of ['wrong-merchant','wrong-source','wrong-amount','provider-invalid','provider-unavailable'])test(venue+' prevents financial credit: '+mode,()=>scenario('fixture-new','fixture-new',mode,venue));
  for(const mode of ['no-transition','expired-transition','post-cutoff-attempt'])test(venue+' rejects previous key: '+mode,()=>scenario('fixture-old','fixture-new',mode,venue));
  test(venue+' recovers retained new-key notification without relying on provider retry',()=>scenario('fixture-new','fixture-old','recover',venue));
  test(venue+' recovers retained previous-key notification after secure configuration',()=>scenario('fixture-old','fixture-new','recover-old',venue));
  test(venue+' different callback payload cannot duplicate provider payment or ticket',()=>scenario('fixture-new','fixture-new','duplicate-variant',venue));
  test(venue+' ticket failure after financial commit recovers without another payment',()=>scenario('fixture-new','fixture-new','ticket-failure-once',venue));
  test(venue+' legacy previous-key ticket failure recovers the provider-bound payment only',()=>scenario('fixture-old','fixture-new','legacy-ticket-failure-once',venue));
}
