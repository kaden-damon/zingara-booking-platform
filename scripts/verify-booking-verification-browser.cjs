/* eslint-disable @typescript-eslint/no-require-imports -- Actual Next routes and PostgreSQL fixture service, never Production. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),sharp=require("sharp"),crypto=require("node:crypto");
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const base="http://127.0.0.1:4197",fixture="http://127.0.0.1:4591";
async function run(){
  const output=path.resolve("local-evidence/preview");fs.mkdirSync(output,{recursive:true});
  const sessions={};for(const reviewer of ["owner","fatima","other"])sessions[reviewer]=await(await fetch(`${fixture}/_fixture/session?reviewer=${reviewer}`)).json();
  async function api(url,reviewer="owner",options={}){return fetch(base+url,{...options,headers:{Authorization:`Bearer ${sessions[reviewer].access_token}`,Origin:base,"Content-Type":"application/json",...options.headers}});}
  assert.equal((await fetch(base+"/verify")).status,404);
  assert.equal((await fetch(base+"/api/verify",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:'{"action":"request-code"}'})).status,503);
  assert.equal((await fetch(base+"/api/scam-reports",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:'{}'})).status,503);
  assert.equal((await fetch(base+"/api/admin/verification-preview")).status,401);
  assert.equal((await api("/api/admin/verification-preview","other")).status,403);
  assert.equal((await api("/api/admin/verification-preview","fatima")).status,200);
  assert.equal((await api("/api/admin/verification-module","owner",{method:"PATCH",body:JSON.stringify({publicEnabled:true})})).status,403);
  assert.equal((await api("/api/admin/verification-module","fatima",{method:"PATCH",body:JSON.stringify({publicEnabled:false})})).status,403);
  const fixtures=await(await api("/api/admin/verification-preview")).json();assert.equal(fixtures.fixtures.length,24);
  for(const f of fixtures.fixtures){
    const challenge=await(await api("/api/admin/verification-preview","owner",{method:"POST",body:JSON.stringify({action:"request-code",reference:f.reference,email:f.email,requestId:crypto.randomUUID()})})).json();
    assert.match(challenge.previewCode,/^\d{6}$/);
    const confirmed=await api("/api/admin/verification-preview","owner",{method:"POST",body:JSON.stringify({action:"confirm-code",challengeId:challenge.challengeId,code:challenge.previewCode})});
    assert.equal(confirmed.status,200);const cookie=confirmed.headers.get("set-cookie").split(";")[0];
    const result=await(await api("/api/admin/verification-preview","owner",{method:"POST",headers:{Cookie:cookie},body:JSON.stringify({action:"verify",ticket:f.ticket})})).json();
    assert.equal(result.venue,f.venue);
    const scenario=f.key.split("-")[1];const expected={paid:"eligible",deposit:"box-office",comp:"eligible",cancelled:"ineligible",used:"used",review:"box-office",corporate:"eligible",buyout:"eligible",dineplan:"eligible",unpaid:"box-office",refunded:"ineligible",expired:"ineligible"};
    assert.equal(result.admission,expected[scenario]);
    const replay=await api("/api/admin/verification-preview","owner",{method:"POST",body:JSON.stringify({action:"confirm-code",challengeId:challenge.challengeId,code:challenge.previewCode})});assert.equal(replay.status,400);
  }
  const browser=await chromium.launch({headless:true,executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:"reduce"});
    await context.addInitScript(session=>localStorage.setItem("sb-127-auth-token",JSON.stringify(session)),sessions.owner);
    const page=await context.newPage();const errors=[];let submittedBody,submittedResult;
    page.on("pageerror",e=>errors.push(e.message));
    page.on("response",async response=>{if(response.url()===base+"/api/admin/scam-reports/submit"&&response.status()===200){submittedBody=JSON.parse(response.request().postData());submittedResult=await response.json();}});
    await page.goto(base+"/admin/verification-preview");
    await page.getByRole("button",{name:"Guest Experience",exact:true}).click();
    await page.locator("summary").filter({hasText:/^Fictional booking$/}).click();
    await page.getByLabel("Fictional booking").selectOption("PREVIEW-PAID-CPT");
    await page.getByRole("button",{name:"Send code",exact:true}).click();
    const codeText=await page.getByText(/Private preview code:/).textContent();const code=codeText.match(/\b\d{6}\b/)[0];
    await page.getByLabel("Verification code",{exact:true}).fill(code);await page.getByRole("button",{name:"Verify",exact:true}).click();
    await page.getByRole("heading",{name:"Booking Verified",exact:true}).waitFor();
    assert.match(await page.locator('[data-state="verified"]').textContent(),/PREVIEW-PAID-CPT/);
    for(const [name,width,height] of [["desktop",1440,1000],["tablet",834,1112],["mobile",390,844]]){
      await page.setViewportSize({width,height});await page.evaluate(()=>{window.scrollTo(0,0);return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
      assert.equal(await page.locator("main").count(),1);assert.equal(await page.getByRole("heading",{name:"Booking Verified",exact:true}).count(),1);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:path.join(output,`verification-${name}.png`),fullPage:true});
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.getByRole("button",{name:"Report a Scam",exact:true}).click();
    await page.getByLabel("Your name",{exact:true}).fill("Avery Example");await page.getByLabel("Your email",{exact:true}).fill("avery@example.invalid");
    await page.getByLabel("What happened?",{exact:true}).fill("Fictional private preview report. No real payment or complaint.");
    const image=path.join(output,"fictional-evidence.png");await sharp({create:{width:600,height:350,channels:3,background:"#202020"}}).png().toFile(image);
    await page.locator("summary").filter({hasText:/^Supporting images \(optional\)$/}).click();
    await page.getByLabel("Supporting images (optional)").setInputFiles(image);
    await page.getByLabel("I understand that a report does not verify a booking, guarantee admission or establish fraud.").check();
    await page.getByRole("button",{name:"Submit report",exact:true}).click();await page.getByRole("heading",{name:"Report Received"}).waitFor();
    const reference=(await page.getByRole("status").filter({hasText:/SCAM-\d{6,}/}).textContent()).match(/SCAM-\d{6,}/)[0];
    await page.screenshot({path:path.join(output,"scam-acknowledgement.png"),fullPage:true});
    await page.getByRole("button",{name:"Scam Reports",exact:true}).click();
    await page.getByLabel("Search reports",{exact:true}).fill(reference);
    await page.getByRole("button").filter({hasText:reference}).click();
    const article=page.getByRole("region",{name:"Report details"});await article.getByLabel("Internal note").fill("Fictional review complete; legal hold protects evidence.");
    await article.getByRole("img",{name:"Submitted evidence 1"}).waitFor();
    assert.equal(await article.getByRole("img").evaluate(img=>img.complete&&img.naturalWidth>0),true);
    assert.equal(await article.getByRole("combobox").count(),0);
    assert.equal(await article.getByRole("button",{name:"Download image",exact:true}).count(),0);
    assert.equal(await article.getByLabel("Keep this report and evidence").isVisible(),false);
    await article.getByText("Advanced Options",{exact:true}).click();
    await article.getByLabel("Keep this report and evidence").check();
    await fetch(fixture+"/_fixture/fail-next-update");await article.getByRole("button",{name:"Save Changes",exact:true}).click();
    await page.getByRole("alert").filter({hasText:/could not be saved/}).waitFor();
    assert.equal(await article.getByLabel("Internal note").inputValue(),"Fictional review complete; legal hold protects evidence.");
    assert.equal(await article.getByRole("checkbox").isChecked(),true);
    await article.getByRole("button",{name:"Save Changes",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Changes saved."}).waitFor();
    assert.equal(await article.getByRole("button",{name:"Download report",exact:true}).isVisible(),false);
    await article.getByText("Advanced Options",{exact:true}).click();
    await page.screenshot({path:path.join(output,"admin-case.png"),fullPage:true});
    const downloadPromise=page.waitForEvent("download");await article.getByRole("button",{name:"Download report",exact:true}).click();const download=await downloadPromise;await download.saveAs(path.join(output,"fictional-case.zip"));
    assert.equal(await download.failure(),null);
    await article.getByRole("button",{name:"Mark as Reviewed",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Report reviewed."}).waitFor();
    assert.equal(await page.getByRole("region",{name:"Report details"}).count(),0);
    await page.getByRole("button",{name:"Reviewed",exact:true}).click();
    await page.getByRole("button").filter({hasText:reference}).click();
    for(const [name,width,height]of [["desktop",1440,1000],["tablet",834,1112],["mobile",390,844]]) {
      await page.setViewportSize({width,height});await page.evaluate(()=>{window.scrollTo(0,0);return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:path.join(output,`scam-register-${name}.png`),fullPage:true});
    }
    const loaded=await(await api("/api/admin/scam-reports?dataset=preview&search="+reference)).json();assert.equal(loaded.total,1);
    const id=loaded.rows[0].id;const details=await(await api(`/api/admin/scam-reports?dataset=preview&id=${id}`)).json();assert.equal(details.report.status,"new");assert.ok(details.report.reviewed_at);assert.equal(details.report.legal_hold,true);assert.equal(details.evidence.length,1);
    const duplicate=await(await api("/api/admin/scam-reports/submit","owner",{method:"POST",body:JSON.stringify(submittedBody)})).json();assert.equal(duplicate.id,id);
    assert.equal((await api("/api/admin/scam-reports/submit?upload=true","owner",{method:"POST",headers:{"x-report-id":id,"x-upload-token":submittedResult.uploadToken,"x-file-name":"fake.pdf","Content-Type":"application/pdf"},body:"%PDF-1.7"})).status,400);
    const imageResponse=await api(`/api/admin/scam-reports/evidence?id=${details.evidence[0].id}`);assert.equal(imageResponse.status,200);assert.equal(imageResponse.headers.get("referrer-policy"),"no-referrer");
    assert.equal((await api(`/api/admin/scam-reports/evidence?id=${details.evidence[0].id}`,"other")).status,403);
    const revisions=await Promise.all(["owner","fatima"].map(reviewer=>api("/api/admin/scam-reports",reviewer,{method:"PATCH",body:JSON.stringify({id,revision:details.report.revision,action:"save",legalHold:true,note:"Concurrent fictional review"})})));
    assert.deepEqual(revisions.map(r=>r.status).sort(),[200,409]);
    assert.equal((await api("/api/admin/scam-reports?dataset=live")).status,200);
    const summary=await(await fetch(fixture+"/_fixture/summary")).json();assert.equal(summary.bookings,0);assert.deepEqual(summary.reports,[{dataset:"preview",count:1}]);assert.equal(summary.objects,2);
    async function seed(pathname,input,method="POST"){
      const response=await fetch(fixture+"/rest/v1/"+pathname,{method,headers:{apikey:"fictional-local-fixture-service-key","Content-Type":"application/json"},body:JSON.stringify(input)});
      assert.equal(response.status,200);return response.json();
    }
    const staffBefore=await(await fetch(fixture+"/rest/v1/staff_profiles",{headers:{apikey:"fictional-local-fixture-service-key"}})).json();
    const records=[{id,reference,reviewed:true,dataset:"preview"}];
    const seedInput={contactEmail:"fixture@example.invalid",contactName:"Paging cohort",description:"Paging cohort",website:"https://example.invalid",websiteHost:"example.invalid",reportedPhone:"",phoneKey:"",reportedEmail:"",amountPaid:"12.34",paymentMethod:"Fictional EFT"};
    for(let n=0;n<23;n++){
      const created=await seed("rpc/submit_scam_report",{p_key:crypto.randomUUID(),p_fingerprint:"paging-"+n,p_upload_hash:"fictional-only-hash",p_dataset:"preview",p_actor:"e8598359-54a0-4e1f-a635-1ec8ae02cb78",p_input:{...seedInput,contactName:"Paging cohort "+n}});
      records.push({...created,reviewed:false,dataset:"preview"});
    }
    const live=await seed("rpc/submit_scam_report",{p_key:crypto.randomUUID(),p_fingerprint:"live-boundary",p_upload_hash:"fictional-only-hash",p_dataset:"live",p_actor:null,p_input:seedInput});
    records.push({...live,reviewed:false,dataset:"live"});
    const png=await fs.promises.readFile(image),sha=crypto.createHash("sha256").update(png).digest("hex");
    const liveImage=await seed("rpc/reserve_scam_evidence",{p_report:live.id,p_token:"fictional-only-hash",p_id:crypto.randomUUID(),p_name:"fictional.png",p_type:"image/png",p_size:png.length,p_sha:sha});
    for(const storagePath of [liveImage.storage_path,liveImage.preview_path]) assert.equal((await fetch(fixture+"/storage/v1/object/scam-report-evidence/"+storagePath,{method:"POST",headers:{apikey:"fictional-local-fixture-service-key","Content-Type":"image/png"},body:png})).status,200);
    await seed("scam_report_evidence?id=eq."+liveImage.id,{status:"ready"},"PATCH");
    for(const dataset of ["preview","live"])for(const status of ["","new","reviewed"])for(const search of ["","Paging cohort","impossible-match",reference]){
      const expected=records.filter(r=>r.dataset===dataset&&(!status||(status==="reviewed")===r.reviewed)&&(!search||(search===reference?r.reference===reference:r.reference!==reference&&search==="Paging cohort")));
      const response=await api("/api/admin/scam-reports?"+new URLSearchParams({dataset,status,search}));
      assert.equal(response.status,200);const actual=await response.json();assert.equal(actual.total,expected.length);assert.ok(actual.rows.every(r=>expected.some(e=>e.id===r.id)));
    }
    await page.setViewportSize({width:1440,height:1000});await page.getByRole("button",{name:"New",exact:true}).click();
    await page.getByLabel("Search reports",{exact:true}).fill("Paging cohort");await page.getByText("23 matching reports",{exact:true}).waitFor();
    const list=page.locator('[aria-label="Report list"]');assert.equal(await list.locator("button[aria-pressed]").count(),10);
    assert.equal(await page.getByRole("region",{name:"Report details"}).count(),0);
    await page.getByRole("button",{name:"Next",exact:true}).click();await page.waitForResponse(r=>r.url().includes("/api/admin/scam-reports?")&&new URL(r.url()).searchParams.get("page")==="2");
    assert.equal(await page.getByLabel("Page number",{exact:true}).inputValue(),"2");
    await page.getByLabel("Page number",{exact:true}).fill("3");await page.getByLabel("Page number",{exact:true}).press("Enter");
    await page.waitForResponse(r=>r.url().includes("/api/admin/scam-reports?")&&new URL(r.url()).searchParams.get("page")==="3");
    assert.equal(await list.locator("button[aria-pressed]").count(),3);
    await page.getByLabel("Page number",{exact:true}).fill("0");await page.getByLabel("Page number",{exact:true}).press("Enter");await page.getByText("Enter a whole page number from 1 to 3.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Reviewed",exact:true}).click();await page.getByText("No reports match these filters.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"New",exact:true}).click();await page.getByText("23 matching reports",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Filters",exact:true}).click();await page.getByLabel("Records",{exact:true}).selectOption("live");await page.getByText("1 matching report",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Reset",exact:true}).click();await page.getByText("23 matching reports",{exact:true}).waitFor();
    const target="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    assert.equal((await api("/api/admin/verification-module","fatima",{method:"PATCH",body:JSON.stringify({target,scope:"preview",grant:true})})).status,403);
    assert.equal((await api("/api/admin/verification-module","owner",{method:"PATCH",body:JSON.stringify({target,scope:"preview",grant:true})})).status,200);
    assert.equal((await api("/api/admin/verification-preview","other")).status,200);
    assert.deepEqual(await(await api("/api/admin/verification-module?access=true","other")).json(),{canPreview:true,canManageLive:false,owner:false});
    assert.equal((await api("/api/admin/scam-reports?dataset=live","other")).status,403);
    assert.equal((await api("/api/admin/scam-reports?dataset=live&id="+live.id,"other")).status,403);
    assert.equal((await api("/api/admin/scam-reports/export?id="+live.id,"other")).status,403);
    assert.equal((await api("/api/admin/scam-reports/evidence?id="+liveImage.id,"other")).status,403);
    assert.equal((await api("/api/admin/scam-reports","other",{method:"PATCH",body:JSON.stringify({id:live.id,revision:1,action:"review",note:"denied",legalHold:true})})).status,403);
    assert.equal((await api("/api/admin/scam-reports/export?id="+id,"other")).status,200);
    assert.equal((await api("/api/admin/verification-module","owner",{method:"PATCH",body:JSON.stringify({target,scope:"preview",grant:false})})).status,200);
    assert.equal((await api("/api/admin/verification-preview","other")).status,403);
    assert.equal((await api("/api/admin/scam-reports/export?id="+id,"other")).status,403);
    assert.deepEqual(await(await fetch(fixture+"/rest/v1/staff_profiles",{headers:{apikey:"fictional-local-fixture-service-key"}})).json(),staffBefore);
    const completedSummary=await(await fetch(fixture+"/_fixture/summary")).json();assert.equal(completedSummary.bookings,0);
    assert.deepEqual(completedSummary.reports.sort((a,b)=>a.dataset.localeCompare(b.dataset)),[{dataset:"live",count:1},{dataset:"preview",count:24}]);
    assert.equal(completedSummary.objects,4);
    assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,checks:"Both venues, saved verification, register selection/review/notes/images/export, concurrent and failed saves, 24 combined-filter comparisons, numbered pagination, independent preview grants, live evidence boundaries and unchanged roles",summary:completedSummary},null,2));
    await context.close();
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
