/* eslint-disable @typescript-eslint/no-require-imports -- No live services: handler transport and failure fixtures. */
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),ts=require("typescript"),assert=require("node:assert/strict"),test=require("node:test"),crypto=require("node:crypto");
function compile(file,resolve,extra={}) {
  const fixtureModule={exports:{}};
  const js=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{module:fixtureModule,exports:fixtureModule.exports,require:resolve,Request,Response,Headers,TextDecoder,Uint8Array,URL,Buffer,Date,console:{error(){}},...extra},{filename:file});return fixtureModule.exports;
}
function harness(venue="cape-town",envOverrides={}) {
  const env={BOOKING_VERIFICATION_ENABLED:"true",NEXT_PUBLIC_APP_URL:"https://fictional.invalid",SUPABASE_SERVICE_ROLE_KEY:"fictional-test-key-not-a-credential",...envOverrides};
  const tables={verification_module_settings:[{id:true,public_enabled:true}],bookings:[{id:"11111111-1111-4111-8111-111111111111",booking_reference:"ZNG-FICTION",customer_id:"customer",show_id:"show",booking_status:"confirmed",payment_status:"fully_paid",total_amount:3000,amount_paid:3000,balance_outstanding:0,archived_at:null}],customers:[{id:"customer",email:"avery@example.invalid"}],shows:[{id:"show",date:"2027-01-10",time:"18:00",venue}],tickets:[{id:"ticket",booking_id:"11111111-1111-4111-8111-111111111111",ticket_code:"ZNG-FICTION-T1",ticket_status:"valid"}],ticket_validations:[],payfast_reconciliation_actions:[],booking_verification_challenges:[],booking_verification_sessions:[]};
  tables.payments=[{id:"payment",booking_id:tables.bookings[0].id,amount:3000,method:"payfast",payment_status:"fully_paid",payment_type:"full_payment",processed_at:"2026-12-25T00:00:00Z",provider_transaction_id:"fictional-provider",provider_gross_amount:3000,reference:"ZNG-FICTION",manualEvidence:[],reversals:[],refunds:[]}];
  const calls=[],mutations=[],outbox=[],deferred=[],jar=new Map();let rateMode="allowed",failedTable="";
  const client={from(table){calls.push(table);let filters=[],operation="read",payload,duplicate=false;
    const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},in(k,v){if(!k.includes("."))filters.push(r=>v.includes(r[k]));return q;},gt(k,v){filters.push(r=>r[k]>v);return q;},limit(){return q;},
      upsert(p){operation="insert";payload=p;duplicate=true;return q;},update(p){operation="update";payload=p;return q;},insert(p){operation="insert";payload=p;return q;},
      single(){return execute(true);},maybeSingle(){return execute(true);},then(resolve,reject){return execute(false).then(resolve,reject);}};
    async function execute(single){
      if(table===failedTable)return {data:null,error:{message:"fixture database failure"}};
      if(!tables[table])throw Error("Unplanned table "+table);
      let found=tables[table].filter(r=>filters.every(f=>f(r)));
      if(operation==="insert") {if(duplicate&&tables[table].some(r=>r.id===payload.id))found=[];else {const r={...payload,attempts:0,expires_at:new Date(Date.now()+600000).toISOString(),consumed_at:null};tables[table].push(r);found=[r];mutations.push(table);}}
      if(operation==="update"){found.forEach(r=>Object.assign(r,payload));mutations.push(table);}
      return {data:single?(found[0]??null):found,error:null};
    }return q;},
    async rpc(name,p){
      if(name==="check_platform_rate_limit")return rateMode==="error"?{data:null,error:{}}:{data:{allowed:rateMode==="allowed",retry_after_seconds:300},error:null};
      if(name==="consume_booking_verification_code"){
        const c=tables.booking_verification_challenges.find(c=>c.id===p.p_id);
        if(!c||c.consumed_at||c.attempts>=8||c.expires_at<=new Date().toISOString())return {data:false,error:null};c.attempts++;
        if(c.code_hash!==p.p_hash||c.contact_hash!==p.p_contact)return {data:false,error:null};
        c.consumed_at=new Date().toISOString();tables.booking_verification_sessions.push({token_hash:p.p_session_hash,booking_id:c.booking_id,preview_booking_id:c.preview_booking_id,reviewer_id:c.reviewer_id,contact_hash:p.p_contact,expires_at:new Date(Date.now()+1800000).toISOString()});return {data:true,error:null};
      }throw Error("Unplanned RPC "+name);
    }};
  const security=compile("src/lib/verificationSecurity.ts",name=>name==="./rateLimit"?{getRateLimitIdentity:()=>"fictional-ip"}:require(name),{process:{env}});
  const record=compile("src/lib/bookingVerificationRecords.ts",name=>name==="./bookingVerification"?require("./bookingVerification.ts"):require(name));
  const resolver=name=>{
    if(name==="next/headers")return {cookies:async()=>({get:key=>jar.has(key)?{value:jar.get(key)}:undefined,set:(key,value)=>jar.set(key,value)})};
    if(name==="next/server")return {after:fn=>deferred.push(fn)};
    if(name==="./supabase/serverAdmin")return {getServiceClient:()=>client};
    if(name==="./email/smtp")return {sendZingaraEmail:async input=>{outbox.push(input);return {ok:true};}};
    if(name==="./email/customerEmail")return {createBrandedCustomerEmail:async input=>({html:input.message,attachments:[]})};
    if(name==="./verificationSecurity")return security;
    if(name==="./bookingVerificationRecords")return record;
    if(name.startsWith("./"))return require(path.resolve("src/lib",name+".ts"));
    return require(name);
  };
  const handler=compile("src/lib/bookingVerificationHandler.ts",resolver,{process:{env:{NODE_ENV:"test"}}});
  const request=(body,origin="https://fictional.invalid")=>new Request("https://fictional.invalid/api/verify",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
  const invoke=(body,actor)=>handler.handleBookingVerification(request(body),actor);
  return {env,tables,calls,mutations,outbox,jar,security,request,invoke,setRate:m=>rateMode=m,setFailure:t=>failedTable=t,async drain(){while(deferred.length)await deferred.shift()();}};
}
for(const venue of ["cape-town","johannesburg"])test(`ownership, replay, no information before proof and read-only result: ${venue}`,async()=>{
  const h=harness(venue),requestId=crypto.randomUUID();
  assert.equal((await h.invoke({action:"verify"})).status,401);
  const response=await h.invoke({action:"request-code",reference:"ZNG-FICTION",email:"avery@example.invalid",requestId});
  const body=await response.json();assert.equal(response.status,200);assert.equal(body.previewCode,undefined);assert.equal(body.reference,undefined);
  assert.equal(h.calls.includes("bookings"),false);await h.drain();assert.equal(h.outbox.length,1);assert.equal(h.outbox[0].to,"avery@example.invalid");assert.equal(h.outbox[0].cc,null);
  const code=h.outbox[0].message.match(/code is (\d{6})/)[1];
  await h.invoke({action:"request-code",reference:"ZNG-FICTION",email:"avery@example.invalid",requestId});await h.drain();assert.equal(h.outbox.length,1);
  assert.equal((await h.invoke({action:"confirm-code",challengeId:body.challengeId,code:"wrong"})).status,400);
  assert.equal((await h.invoke({action:"confirm-code",challengeId:body.challengeId,code})).status,200);
  assert.equal((await h.invoke({action:"confirm-code",challengeId:body.challengeId,code})).status,400);
  const before=JSON.stringify(h.tables.bookings);const writes=h.mutations.length;
  const verified=await h.invoke({action:"verify",ticket:"ZNG-FICTION-T1"});const v=await verified.json();assert.equal(v.state,"verified");assert.equal(v.venue,venue);assert.equal(v.recordedPaid,3000);
  assert.equal(JSON.stringify(v).includes("avery"),false);assert.equal(JSON.stringify(v).includes("customer"),false);assert.equal(h.mutations.length,writes);assert.equal(JSON.stringify(h.tables.bookings),before);
  assert.equal(verified.headers.get("cache-control"),"private, no-store");
  assert.equal((await (await h.invoke({action:"verify",ticket:"OTHER-BOOKING"})).json()).state,"ineligible");
  h.tables.customers[0].email="changed@example.invalid";assert.equal((await h.invoke({action:"verify"})).status,401);
});
test("unknown and incorrect contacts have the same immediate public response",async()=>{
  const h=harness();const id=crypto.randomUUID();
  const replies=[];for(const pair of [["NO-BOOKING","avery@example.invalid"],["ZNG-FICTION","wrong@example.invalid"],["ZNG-FICTION","avery@example.invalid"]])replies.push(await (await h.invoke({action:"request-code",reference:pair[0],email:pair[1],requestId:id})).text());
  assert.equal(replies[0],replies[1]);assert.equal(replies[1],replies[2]);assert.equal(h.outbox.length,0);
});
test("public gate, closed database/limiter, cross-origin and malformed requests",async()=>{
  const h=harness("cape-town",{BOOKING_VERIFICATION_ENABLED:"false"});assert.equal((await h.invoke({action:"request-code"})).status,503);assert.equal(h.calls.length,0);
  h.env.BOOKING_VERIFICATION_ENABLED="true";h.tables.verification_module_settings[0].public_enabled=false;assert.equal((await h.invoke({action:"request-code"})).status,503);assert.equal(h.outbox.length,0);
  h.tables.verification_module_settings[0].public_enabled=true;h.setRate("error");assert.equal((await h.invoke({action:"request-code"})).status,503);
  h.setRate("blocked");assert.equal((await h.invoke({action:"request-code"})).status,429);h.setRate("allowed");
  assert.equal((await h.security.enforceVerificationLimit({rpc:async()=>({data:null,error:{}})},h.request({}),"fixture",1)).status,503);
  assert.equal(h.security.sameOriginRequest(h.request({},"https://attacker.invalid")),false);
  assert.equal((await h.invoke(null)).status,400);assert.equal((await h.invoke([])).status,400);
  await assert.rejects(h.security.readBoundedBody(h.request({large:"x".repeat(10000)}),4096),/BODY_TOO_LARGE/);
});
test("expired sessions and preview challenges cannot cross the public boundary",async()=>{
  const h=harness();h.jar.set("zingara-verification","x".repeat(43));h.tables.booking_verification_sessions.push({token_hash:h.security.hashVerificationToken("x".repeat(43)),reviewer_id:null,expires_at:"2000-01-01T00:00:00Z"});
  assert.equal((await h.invoke({action:"verify"})).status,401);
  const challengeId=crypto.randomUUID();h.tables.booking_verification_challenges.push({id:challengeId,reviewer_id:"fictional-reviewer",code_hash:h.security.hashVerificationCode(challengeId,"123456")});
  assert.equal((await h.invoke({action:"confirm-code",challengeId,code:"123456"})).status,400);
});
test("case manager access never follows Super Admin role alone",async()=>{
  for(const [id,allowed]of [["kaden",true],["fatima",true],["tracy",false],["unrelated-super-admin",false]]){
    const auth={error:null,serviceClient:{rpc:async(name,p)=>{assert.equal(name,"verification_staff_access");assert.equal(p.p_actor,id);assert.equal(p.p_user,id+"-user");return {data:{canManageLive:allowed,canPreview:allowed},error:null};}},staffProfile:{id,active:true},user:{id:id+"-user"}};
    const access=compile("src/lib/scamCaseAccess.ts",name=>name==="./supabase/serverAdmin"?{requireActiveStaff:async()=>auth}:name==="./platformOwnerAccess"?{hasPlatformOwnerBinding:()=>id==="kaden"}:name==="./verificationSecurity"?{privateVerificationResponse:(v,status)=>Response.json(v,{status})}:require(name),{process:{env:{BOOKING_VERIFICATION_PREVIEW_ENABLED:"true"}}});
    const result=await access.requireScamCaseAccess(new Request("https://fictional.invalid"));assert.equal(!result.error,allowed);if(!allowed)assert.equal(result.error.status,403);
  }
});
test("scam notifications require approval, never send previews and never retry ambiguous delivery",async()=>{
  for(const mode of ["disabled","unapproved","preview","route-off","success","failure"]){
    let sends=0,claims=0,logs=0;const claimed=new Set(),completed=[];
    const client={from(table){let payload;return {select(){return this;},eq(){return this;},upsert(value){payload=value;return this;},
      single:async()=>({data:table==="verification_module_settings"?{notification_templates_approved:mode!=="unapproved"}:{id:"report",reference:"SCAM-000001",dataset:mode==="preview"?"preview":"live"},error:null}),
      maybeSingle:async()=>{if(claimed.has(payload.event_key))return {data:null,error:null};claimed.add(payload.event_key);claims++;return {data:{id:"delivery"},error:null};}};}};
    const route={enabled:mode!=="route-off",to:[{id:"tracy",email:"tracy@example.invalid"},{id:"fatima",email:"fatima@example.invalid"}],cc:[{id:"kaden",email:"kaden@example.invalid"}]};
    const content=require("./verificationEmailContent.ts");
    const notify=compile("src/lib/scamReportNotification.ts",name=>{
      if(name==="./verificationEmailContent")return content;
      if(name==="./email/customerEmail")return {createBrandedCustomerEmail:async()=>({html:"Branded fictional alert",attachments:[]})};
      if(name==="./email/smtp")return {sendZingaraEmail:async input=>{sends++;assert.deepEqual(input.to,route.to.map(r=>r.email));assert.deepEqual(input.cc,route.cc.map(r=>r.email));assert.doesNotMatch(input.message,/receipt|attachment|amount|phone/);return mode==="failure"?{ok:false,error:"Uncertain fixture outcome"}:{ok:true};}};
      if(name==="./email/staffEmailNotifications")return {loadManagementEmailRoute:async()=>route,staffEmailDispatch:()=>async()=>route,completeStaffEmailDelivery:async(c,id,result)=>completed.push(result.status)};
      if(name==="./email/communicationIdempotency")return {insertCommunicationPayload:async()=>{logs++;}};
      return require(name);
    },{process:{env:{FRAUD_REPORT_NOTIFICATIONS_APPROVED:mode==="disabled"?"false":"true"}}});
    await Promise.all([notify.sendScamReportAlert(client,"report"),notify.sendScamReportAlert(client,"report")]);
    await notify.sendScamReportAlert(client,"report");
    const expected=["success","failure"].includes(mode)?1:0;assert.equal(sends,expected);assert.equal(claims,expected);assert.equal(logs,expected);
    if(expected)assert.deepEqual(completed,[mode==="failure"?"failed":"sent"]);
  }
});
test("preview grants never imply genuine-case authority and either grant can be revoked independently",async()=>{
  for(const flags of [{canPreview:true,canManageLive:false},{canPreview:false,canManageLive:true},{canPreview:true,canManageLive:true},{canPreview:false,canManageLive:false}]){
    let unavailable=false;
    const auth={error:null,serviceClient:{rpc:async(name,p)=>{assert.equal(name,"verification_staff_access");assert.deepEqual(JSON.parse(JSON.stringify(p)),{p_actor:"reviewer",p_user:"reviewer-user"});return {data:flags,error:unavailable?{message:"unavailable"}:null};}},staffProfile:{id:"reviewer",active:true},user:{id:"reviewer-user"}};
    const access=compile("src/lib/scamCaseAccess.ts",name=>name==="./supabase/serverAdmin"?{requireActiveStaff:async()=>auth}:name==="./platformOwnerAccess"?{hasPlatformOwnerBinding:()=>false}:name==="./verificationSecurity"?{privateVerificationResponse:(v,status)=>Response.json(v,{status})}:require(name),{process:{env:{BOOKING_VERIFICATION_PREVIEW_ENABLED:"true"}}});
    for(const dataset of ["preview","live","either"]){
      const result=await access.requireScamCaseAccess(new Request("https://fictional.invalid"),dataset);
      const expected=dataset==="either"?flags.canPreview||flags.canManageLive:dataset==="preview"?flags.canPreview:flags.canManageLive;
      assert.equal(!result.error,expected);if(!expected)assert.equal(result.error.status,403);
    }
    assert.equal(access.canAccessScamDataset(flags,"unexpected"),false);
    unavailable=true;assert.equal((await access.requireScamCaseAccess(new Request("https://fictional.invalid"),"either")).error.status,503);
  }
});
