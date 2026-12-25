/* eslint-disable @typescript-eslint/no-require-imports -- Isolated handler, permission and resource fixtures; never live services. */
const fs=require("node:fs"),vm=require("node:vm"),ts=require("typescript"),assert=require("node:assert/strict"),test=require("node:test"),crypto=require("node:crypto");
function compile(file,resolve,extra={}){
  const m={exports:{}};const js=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext(js,{module:m,exports:m.exports,require:resolve,Request,Response,Headers,TextDecoder,Uint8Array,URL,Buffer,Date,console:{error(){}},...extra},{filename:file});return m.exports;
}
const management=compile("src/lib/verificationManagement.ts",require);
function harness(){
  const rows=[],calls=[],rpcCalls=[];let failure=false,limited=false;
  const auth={owner:false,canPreview:true,canManageLive:false,staffProfile:{id:"reviewer"},user:{id:"reviewer-user"},error:null};
  const client={from(table){calls.push(table);let filters=[],payload=null,offset=0,end=24;
    const q={select(columns){if(table==="staff_profiles"){assert.match(columns,/verification_preview_access!verification_preview_access_staff_profile_id_fkey/);assert.match(columns,/scam_case_access!scam_case_access_staff_profile_id_fkey/);}return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},order(){return q;},range(a,b){offset=a;end=b;return q;},
      upsert(p){payload=p;return q;},maybeSingle(){return execute(true);},then(resolve,reject){return execute(false).then(resolve,reject);}};
    async function execute(single){
      if(failure)return {data:null,error:{message:"fictional database error"}};
      if(table==="staff_profiles")return {data:[{id:"owner",full_name:"Owner",preview:[],live:[]},{id:"reviewer",full_name:"Reviewer",preview:[{staff_profile_id:"reviewer"}],live:[]}],error:null};
      if(table!=="verification_module_activity")throw Error("Unexpected table "+table);
      let found=rows.filter(r=>filters.every(f=>f(r)));
      if(payload){if(rows.some(r=>r.id===payload.id))found=[];else{const r={...payload,created_at:new Date().toISOString(),reviewer:{full_name:"Fictional Reviewer"}};rows.push(r);found=[r];}}
      const count=found.length;found=found.slice(offset,end+1);
      return {data:single?(found[0]??null):found,count,error:null};
    }return q;},rpc:async(name,p)=>{rpcCalls.push({name,p});return {error:null};}};
  auth.serviceClient=client;
  const security={privateVerificationResponse:(value,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store","X-Robots-Tag":"noindex"}}),sameOriginRequest:r=>r.headers.get("origin")==="https://fictional.invalid",enforceVerificationLimit:async()=>limited?Response.json({error:"limit"},{status:429}):null,readBoundedBody:async(r,max)=>{const b=new Uint8Array(await r.arrayBuffer());if(b.length>max)throw Error("BODY_TOO_LARGE");return b;},verificationEnabled:()=>false};
  const resolve=name=>name==="@/lib/scamCaseAccess"?{requireScamCaseAccess:async(r,dataset)=>{assert.ok(["preview","either"].includes(dataset));return auth;}}:name==="@/lib/verificationSecurity"?security:name==="@/lib/verificationManagement"?management:name==="@/lib/scamReports"?{}:name==="@/lib/email/customerEmail"?{}:name==="@/lib/verificationEmailContent"?{}:require(name);
  const feedback=compile("src/app/api/admin/verification-preview/feedback/route.ts",resolve);
  const controls=compile("src/app/api/admin/verification-module/route.ts",resolve);
  const request=(body,origin="https://fictional.invalid")=>new Request("https://fictional.invalid/api/admin/verification-preview/feedback",{method:"POST",headers:{origin},body:typeof body==="string"?body:JSON.stringify(body)});
  return {auth,rows,calls,rpcCalls,feedback,module:controls,request,setFailure:v=>failure=v,setLimited:v=>limited=v};
}
test("feedback accepts only the four approved sections, bounded plain text and a UUID idempotency key",()=>{
  for(const section of ["guest","reports","gallery","feedback"]){const result=management.parseVerificationFeedback({id:crypto.randomUUID(),section,comment:"  Useful\ncomment  ",actor:"forged",createdAt:"forged"});assert.equal(result.comment,"Useful\ncomment");assert.deepEqual(Object.keys(result).sort(),["comment","id","section"]);}
  for(const bad of [null,[],{}, {id:"guessed",section:"guest",comment:"x"}, {id:crypto.randomUUID(),section:"activation",comment:"x"},...[''," ","x".repeat(3001),"x\u0000y"].map(comment=>({id:crypto.randomUUID(),section:"guest",comment}))])assert.throws(()=>management.parseVerificationFeedback(bad));
  assert.equal(management.parseVerificationFeedback({id:crypto.randomUUID(),section:"guest",comment:"x".repeat(3000)}).comment.length,3000);
});
test("feedback binds reviewer and time on the server; concurrent retries insert exactly once",async()=>{
  const h=harness(),body={id:crypto.randomUUID(),section:"guest",comment:"Fictional feedback",actor_id:"owner",created_at:"2000-01-01"};
  const responses=await Promise.all(Array.from({length:4},()=>h.feedback.POST(h.request(body))));assert.ok(responses.every(r=>r.status===200));assert.equal(h.rows.length,1);assert.equal(h.rows[0].actor_id,"reviewer");assert.notEqual(h.rows[0].created_at,body.created_at);assert.equal(h.rows[0].action,"preview-feedback-submitted");assert.deepEqual(h.calls.filter(t=>t!=="verification_module_activity"),[]);
  assert.equal((await h.feedback.POST(h.request({...body,comment:"different"}))).status,409);
  h.auth.staffProfile={id:"different-reviewer"};assert.equal((await h.feedback.POST(h.request(body))).status,409);assert.equal(h.rows.length,1);
});
test("only owner retrieves all feedback; reviewers see their own with exact pagination",async()=>{
  const h=harness();for(let n=0;n<52;n++)h.rows.push({id:String(n),actor_id:n<27?"reviewer":"other",action:"preview-feedback-submitted",detail:{section:"gallery",comment:String(n)},created_at:new Date().toISOString(),reviewer:{full_name:"Fictional reviewer"}});
  h.rows.push({id:"not-feedback",actor_id:"reviewer",action:"grant",detail:{}});
  const url="https://fictional.invalid/api/admin/verification-preview/feedback";
  let data=await(await h.feedback.GET(new Request(url))).json();assert.equal(data.total,27);assert.equal(data.rows.length,25);assert.equal(data.owner,false);
  data=await(await h.feedback.GET(new Request(url+"?page=2"))).json();assert.equal(data.rows.length,2);assert.ok(data.rows.every(r=>Number(r.comment)<27));
  h.auth.owner=true;data=await(await h.feedback.GET(new Request(url))).json();assert.equal(data.total,52);assert.equal(data.rows.length,25);assert.equal(data.owner,true);
  for(const page of ["0","1.5","abc","100001"])assert.equal((await h.feedback.GET(new Request(url+"?page="+page))).status,400);
});
test("feedback fails closed for unauthenticated/revoked access, cross-origin, limits, malformed and database failures",async()=>{
  const h=harness(),body={id:crypto.randomUUID(),section:"reports",comment:"Retry me"};
  for(const status of [401,403]){h.auth.error=Response.json({error:"denied"},{status});assert.equal((await h.feedback.POST(h.request(body))).status,status);assert.equal((await h.feedback.GET(new Request("https://fictional.invalid"))).status,status);}h.auth.error=null;assert.equal(h.calls.length,0);
  assert.equal((await h.feedback.POST(h.request(body,"https://untrusted.invalid"))).status,403);
  h.setLimited(true);assert.equal((await h.feedback.POST(h.request(body))).status,429);h.setLimited(false);
  for(const input of ["not-json",JSON.stringify({...body,comment:"x".repeat(5000)})])assert.equal((await h.feedback.POST(h.request(input))).status,400);
  h.setFailure(true);assert.equal((await h.feedback.POST(h.request(body))).status,503);assert.equal((await h.feedback.GET(new Request("https://fictional.invalid"))).status,503);h.setFailure(false);
  assert.equal((await h.feedback.POST(h.request(body))).status,200);assert.equal(h.rows.length,1);
});
test("preview-only reviewers cannot read settings or staff grants or change access",async()=>{
  const h=harness();for(const suffix of ["","?staff=true"])assert.equal((await h.module.GET(new Request("https://fictional.invalid/"+suffix))).status,403);
  assert.equal(h.calls.length,0);assert.deepEqual(await(await h.module.GET(new Request("https://fictional.invalid/?access=true"))).json(),{canPreview:true,canManageLive:false,owner:false});
  assert.equal((await h.module.PATCH(h.request({target:crypto.randomUUID(),scope:"live",grant:true}))).status,403);assert.equal(h.rpcCalls.length,0);
});
test("owner staff matrix preserves independent grants and existing audited configure operations",async()=>{
  const h=harness();h.auth.owner=true;h.auth.staffProfile={id:"owner"};
  const matrix=await(await h.module.GET(new Request("https://fictional.invalid/?staff=true"))).json();assert.equal(matrix.staff[0].owner,true);assert.equal(matrix.staff[0].canPreview,true);assert.equal(matrix.staff[1].canPreview,true);assert.equal(matrix.staff[1].canManageLive,false);
  const target=crypto.randomUUID();for(const scope of ["preview","live"])for(const grant of [true,false])assert.equal((await h.module.PATCH(h.request({target,scope,grant}))).status,200);
  assert.deepEqual(h.rpcCalls.map(c=>c.name),["configure_verification_preview_access","configure_verification_preview_access","configure_verification_module","configure_verification_module"]);assert.ok(h.rpcCalls.every(c=>c.p.p_actor==="owner"&&c.p.p_target===target));
});
const resourceHelper=compile("src/lib/verificationPreviewResources.ts",require,{process});
test("protected bundle contains exact approved 74 screenshots, original HTML and eight-page PDF with verified hashes",async()=>{
  const metadata=JSON.parse(fs.readFileSync("private/verification-preview/resources.json","utf8"));assert.equal(metadata.entries.filter(n=>n.endsWith(".png")).length,74);
  for(const [name,hash]of [["gallery.zip",metadata.gallerySha256],["Booking-Ticket-Verification.pdf",metadata.guideSha256]]){const r=await resourceHelper.readVerificationPreviewResource(name);assert.equal(crypto.createHash("sha256").update(r.bytes).digest("hex"),hash);}
  const JSZip=require("jszip"),zip=await JSZip.loadAsync((await resourceHelper.readVerificationPreviewResource("gallery.zip")).bytes);
  for(const name of metadata.entries){const r=await resourceHelper.readVerificationPreviewResource(name);assert.ok(r);assert.equal(Buffer.compare(r.bytes,await zip.file(name).async("nodebuffer")),0);}
  assert.equal((await resourceHelper.readVerificationPreviewResource("Booking-Ticket-Verification.pdf")).bytes.subarray(0,5).toString(),"%PDF-");
  for(const name of ["../index.html","/etc/passwd","%2e%2e","gallery.zip?token=x","missing.png",""])assert.equal(await resourceHelper.readVerificationPreviewResource(name),null);
});
test("every resource GET and HEAD authenticates before reading; direct resources are private and non-indexable",async()=>{
  for(const method of ["GET","HEAD"])for(const status of [401,403,200]){
    let reads=0;const route=compile("src/app/api/admin/verification-preview/resources/route.ts",name=>name==="@/lib/scamCaseAccess"?{requireScamCaseAccess:async(r,dataset)=>{assert.equal(dataset,"preview");return {error:status===200?null:Response.json({error:"denied"},{status})};}}:name==="@/lib/verificationPreviewResources"?{readVerificationPreviewResource:async()=>{reads++;return {bytes:Buffer.from("fictional"),type:"image/png"};}}:name==="@/lib/verificationSecurity"?{privateVerificationResponse:Response.json}:require(name));
    const response=await route[method](new Request("https://fictional.invalid/?file=approved.png"));assert.equal(response.status,status);assert.equal(reads,status===200?1:0);if(status===200){assert.match(response.headers.get("cache-control"),/private, no-store/);assert.match(response.headers.get("x-robots-tag"),/noindex/);assert.equal(response.headers.get("x-content-type-options"),"nosniff");assert.match(response.headers.get("content-security-policy"),/frame-ancestors 'none'/);}if(method==="HEAD")assert.equal(await response.text(),"");
  }
});
test("management UI reuses normal authentication, explicit tabs, sandboxed blobs and lazy loaded modules",()=>{
  const gallery=fs.readFileSync("src/app/admin/VerificationGallery.tsx","utf8"),workspace=fs.readFileSync("src/app/admin/FraudReportsWorkspace.tsx","utf8"),access=fs.readFileSync("src/app/admin/VerificationAccessManagement.tsx","utf8");
  assert.match(gallery,/auth.getSession/);assert.match(gallery,/sandbox="allow-same-origin allow-popups allow-downloads"/);assert.match(gallery,/URL.revokeObjectURL/);assert.doesNotMatch(gallery,/\?token=|allow-scripts/);assert.match(gallery,/default-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; base-uri 'none'; form-action 'none'/);
  for(const label of ["Guest Experience","Scam Reports","Preview Gallery","Feedback"])assert.ok(workspace.includes(label));assert.match(workspace,/dynamic\(/);assert.match(access,/Manage Scam Reports/);assert.match(access,/scope, grant/);
  assert.match(fs.readFileSync("next.config.ts","utf8"),/private\/verification-preview\/\*/);assert.equal(fs.existsSync("public/verification-preview"),false);
});
