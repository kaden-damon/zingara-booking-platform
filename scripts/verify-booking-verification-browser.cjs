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
    await page.getByRole("button",{name:"Verify a Booking",exact:true}).click();
    await page.getByLabel("Fictional booking").selectOption("PREVIEW-PAID-CPT");
    await page.getByRole("button",{name:"Send code",exact:true}).click();
    const codeText=await page.getByText(/Private preview code:/).textContent();const code=codeText.match(/\b\d{6}\b/)[0];
    await page.getByLabel("Verification code",{exact:true}).fill(code);await page.getByRole("button",{name:"Verify booking",exact:true}).click();
    await page.getByRole("heading",{name:"Booking Verified",exact:true}).waitFor();
    assert.match(await page.locator('[data-state="verified"]').textContent(),/PREVIEW-PAID-CPT/);
    for(const [name,width,height] of [["desktop",1440,1000],["tablet",834,1112],["mobile",390,844]]){
      await page.setViewportSize({width,height});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.locator("main").count(),1);assert.equal(await page.getByRole("heading",{name:"Verify Your Booking",exact:true}).count(),1);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:path.join(output,`verification-${name}.png`),fullPage:true});
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.getByRole("button",{name:"Report a Scam",exact:true}).click();
    await page.getByLabel("Your name",{exact:true}).fill("Avery Example");await page.getByLabel("Your email",{exact:true}).fill("avery@example.invalid");
    await page.getByLabel("What happened?",{exact:true}).fill("Fictional private preview report. No real payment or complaint.");
    const image=path.join(output,"fictional-evidence.png");await sharp({create:{width:600,height:350,channels:3,background:"#202020"}}).png().toFile(image);
    await page.getByLabel("Supporting images (optional)").setInputFiles(image);
    await page.getByLabel("I understand that a report does not verify a booking, guarantee admission or establish fraud.").check();
    await page.getByRole("button",{name:"Submit report",exact:true}).click();await page.getByRole("heading",{name:"Report Received"}).waitFor();
    const reference=(await page.getByRole("status").filter({has:page.getByRole("heading",{name:"Report Received"})}).textContent()).match(/SCAM-\d{6,}/)[0];
    await page.screenshot({path:path.join(output,"scam-acknowledgement.png"),fullPage:true});
    await page.getByRole("button",{name:"Scam Reports",exact:true}).click();await page.getByRole("button",{name:"Search",exact:true}).click();
    await page.getByRole("button").filter({hasText:reference}).click();
    const article=page.locator("article");await article.getByLabel("Internal note").fill("Fictional review complete; legal hold protects evidence.");
    await article.getByRole("combobox").selectOption("closed");
    assert.equal(await article.getByLabel("Keep this report and evidence").isVisible(),false);
    await article.getByText("Advanced Options",{exact:true}).click();
    await article.getByLabel("Keep this report and evidence").check();
    await fetch(fixture+"/_fixture/fail-next-update");await article.getByRole("button",{name:"Save Changes",exact:true}).click();
    await page.getByRole("alert").filter({hasText:/could not be saved/}).waitFor();
    assert.equal(await article.getByLabel("Internal note").inputValue(),"Fictional review complete; legal hold protects evidence.");
    assert.equal(await article.getByRole("combobox").inputValue(),"closed");assert.equal(await article.getByRole("checkbox").isChecked(),true);
    await article.getByRole("button",{name:"Save Changes",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Changes saved."}).waitFor();
    await page.screenshot({path:path.join(output,"admin-case.png"),fullPage:true});
    const downloadPromise=page.waitForEvent("download");await article.getByRole("button",{name:"Download report",exact:true}).click();const download=await downloadPromise;await download.saveAs(path.join(output,"fictional-case.zip"));
    assert.equal(await download.failure(),null);
    const loaded=await(await api("/api/admin/scam-reports?dataset=preview&search="+reference)).json();assert.equal(loaded.total,1);
    const id=loaded.rows[0].id;const details=await(await api(`/api/admin/scam-reports?dataset=preview&id=${id}`)).json();assert.equal(details.report.status,"closed");assert.equal(details.report.legal_hold,true);assert.equal(details.evidence.length,1);
    const duplicate=await(await api("/api/admin/scam-reports/submit","owner",{method:"POST",body:JSON.stringify(submittedBody)})).json();assert.equal(duplicate.id,id);
    assert.equal((await api("/api/admin/scam-reports/submit?upload=true","owner",{method:"POST",headers:{"x-report-id":id,"x-upload-token":submittedResult.uploadToken,"x-file-name":"fake.pdf","Content-Type":"application/pdf"},body:"%PDF-1.7"})).status,400);
    const imageResponse=await api(`/api/admin/scam-reports/evidence?id=${details.evidence[0].id}`);assert.equal(imageResponse.status,200);assert.equal(imageResponse.headers.get("referrer-policy"),"no-referrer");
    assert.equal((await api(`/api/admin/scam-reports/evidence?id=${details.evidence[0].id}`,"other")).status,403);
    const revisions=await Promise.all(["owner","fatima"].map(reviewer=>api("/api/admin/scam-reports",reviewer,{method:"PATCH",body:JSON.stringify({id,revision:details.report.revision,status:"reviewing",legalHold:true,note:"Concurrent fictional review"})})));
    assert.deepEqual(revisions.map(r=>r.status).sort(),[200,409]);
    assert.equal((await api("/api/admin/scam-reports?dataset=live")).status,200);
    const summary=await(await fetch(fixture+"/_fixture/summary")).json();assert.equal(summary.bookings,0);assert.deepEqual(summary.reports,[{dataset:"preview",count:1}]);assert.equal(summary.objects,2);
    assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,checks:"Actual authenticated Next routes, SQL OTP/session, fictional booking result, scam submission/image, case save/reopen, private export, concurrent conflict, denied roles, default-off public gates",summary},null,2));
    await context.close();
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
