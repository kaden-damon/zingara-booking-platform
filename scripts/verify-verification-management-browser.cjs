/* eslint-disable @typescript-eslint/no-require-imports -- Existing local fictional SQL fixture and actual Next handlers only. */
const assert=require("node:assert/strict"),fs=require("node:fs"),crypto=require("node:crypto"),JSZip=require("jszip");
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const base="http://127.0.0.1:4197",fixture="http://127.0.0.1:4591",target="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
async function main(){
  const sessions={};for(const who of ["owner","fatima","other"])sessions[who]=await(await fetch(`${fixture}/_fixture/session?reviewer=${who}`)).json();
  const api=(url,who="owner",options={})=>fetch(base+url,{...options,headers:{Origin:base,Authorization:`Bearer ${sessions[who].access_token}`,"Content-Type":"application/json",...options.headers}});
  const configure=(scope,grant)=>api("/api/admin/verification-module","owner",{method:"PATCH",body:JSON.stringify({target,scope,grant})});
  const summaryBefore=await(await fetch(fixture+"/_fixture/summary")).json();
  const rowsBefore=await(await fetch(fixture+"/rest/v1/staff_profiles",{headers:{apikey:"fictional-local-fixture-service-key"}})).json();
  const resource="/api/admin/verification-preview/resources?file=";
  for(const file of ["gallery.zip","index.html","Booking-Ticket-Verification.pdf","01-initial-desktop.png"]){
    assert.equal((await fetch(base+resource+file)).status,401);assert.equal((await api(resource+file,"other")).status,403);
    assert.equal((await fetch(base+resource+file,{method:"HEAD"})).status,401);
  }
  assert.equal((await fetch(base+"/private/verification-preview/gallery.zip")).status,404);
  assert.equal((await configure("preview",true)).status,200);
  const reviewerAccess=await(await api("/api/admin/verification-module?access=true","other")).json();assert.deepEqual(reviewerAccess,{canPreview:true,canManageLive:false,owner:false});
  for(const url of ["/api/admin/verification-module","/api/admin/verification-module?staff=true","/api/admin/scam-reports?dataset=live"])
    assert.equal((await api(url,"other")).status,403);
  const metadata=JSON.parse(fs.readFileSync("private/verification-preview/resources.json","utf8"));
  for(const [name,hash]of [["gallery.zip",metadata.gallerySha256],["Booking-Ticket-Verification.pdf",metadata.guideSha256]]){
    const r=await api(resource+name,"other");assert.equal(r.status,200);assert.match(r.headers.get("cache-control"),/private, no-store/);assert.match(r.headers.get("x-robots-tag"),/noindex/);
    assert.equal(crypto.createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex"),hash);
  }
  assert.equal((await api(resource+"..%2Findex.html","other")).status,404);
  const browser=await chromium.launch({headless:true,executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  const contexts=[];const errors=[];const output="local-evidence/management-preview";fs.mkdirSync(output,{recursive:true});
  async function open(who){const c=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:"reduce"});contexts.push(c);await c.addInitScript(session=>localStorage.setItem("sb-127-auth-token",JSON.stringify(session)),sessions[who]);const p=await c.newPage();p.on("pageerror",e=>errors.push(e.message));await p.goto(base+"/admin/verification-preview");await p.getByRole("navigation",{name:"Management preview"}).waitFor();return p;}
  try{
    const owner=await open("owner");await owner.getByRole("button",{name:"Settings",exact:true}).click();
    const preview=owner.getByLabel("Preview Access: Fictional other reviewer",{exact:true}),live=owner.getByLabel("Manage Scam Reports: Fictional other reviewer",{exact:true});
    async function toggle(control,checked){const saved=owner.waitForResponse(r=>r.url().endsWith("/api/admin/verification-module")&&r.request().method()==="PATCH");await control.click();assert.equal((await saved).status(),200);await owner.waitForFunction(({label,checked})=>document.querySelector(`input[aria-label="${label}"]`)?.checked===checked,{label:await control.getAttribute("aria-label"),checked});}
    assert.equal(await preview.isChecked(),true);assert.equal(await live.isChecked(),false);
    await toggle(preview,false);await owner.getByRole("status").filter({hasText:"Access updated."}).waitFor();assert.equal((await api(resource+"gallery.zip","other")).status,403);
    await toggle(live,true);
    assert.equal((await api(resource+"gallery.zip","other")).status,403);assert.equal((await api("/api/admin/scam-reports?dataset=live","other")).status,200);
    await toggle(preview,true);
    await toggle(live,false);
    await owner.reload();await owner.getByRole("button",{name:"Settings",exact:true}).click();assert.equal(await preview.isChecked(),true);assert.equal(await live.isChecked(),false);
    await owner.screenshot({path:output+"/owner-access-desktop.png",fullPage:true});
    const reviewer=await open("other");assert.equal(await reviewer.getByRole("button",{name:"Settings",exact:true}).count(),0);
    assert.equal(await reviewer.getByRole("navigation",{name:"Management preview"}).getByRole("button").count(),4);
    await reviewer.getByRole("button",{name:"Guest Experience",exact:true}).click();await reviewer.getByRole("heading",{name:"Verify Your Booking",exact:true}).waitFor();
    await reviewer.getByRole("button",{name:"Preview Gallery",exact:true}).click();
    const frame=reviewer.frameLocator('iframe[title="Approved screenshot gallery"]');await frame.locator("img").first().waitFor();
    assert.equal(await frame.locator("img").count(),74);
    await frame.locator("img").evaluateAll(async images=>{await Promise.all(images.map(img=>img.decode()));});
    assert.equal(await frame.locator("img").evaluateAll(images=>images.every(i=>i.complete&&i.naturalWidth>0&&i.src.startsWith("blob:"))),true);
    assert.equal(await frame.locator("script").count(),0);
    const initialScroll=await frame.locator("html").evaluate(e=>e.scrollTop);
    const anchor=frame.locator('a[href^="about:srcdoc#"]').last();assert.ok(await anchor.count());await anchor.click();
    await reviewer.waitForTimeout(150);assert.ok(await frame.locator("html").evaluate(e=>e.scrollTop)>initialScroll);
    assert.match(reviewer.url(),/\/admin\/verification-preview$/);
    for(const [name,width,height]of [["desktop",1440,1000],["mobile",390,844]]){
      await reviewer.setViewportSize({width,height});assert.ok(await reviewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await reviewer.screenshot({path:output+`/gallery-${name}.png`,fullPage:true});
    }
    const download=reviewer.waitForEvent("download");await reviewer.getByRole("button",{name:"Download PDF",exact:true}).click();const pdf=await download;await pdf.saveAs(output+"/downloaded-guide.pdf");assert.equal(await pdf.failure(),null);assert.equal(crypto.createHash("sha256").update(fs.readFileSync(output+"/downloaded-guide.pdf")).digest("hex"),metadata.guideSha256);
    const zipDownload=reviewer.waitForEvent("download");await reviewer.getByRole("button",{name:"Download screenshots",exact:true}).click();const zipFile=await zipDownload;await zipFile.saveAs(output+"/downloaded-gallery.zip");const zip=await JSZip.loadAsync(fs.readFileSync(output+"/downloaded-gallery.zip"));assert.equal(Object.keys(zip.files).filter(n=>n.endsWith(".png")).length,74);
    await reviewer.getByRole("button",{name:"Feedback",exact:true}).click();await reviewer.getByRole("heading",{name:"Your feedback",exact:true}).waitFor();
    await reviewer.getByRole("combobox",{name:/^Section/}).selectOption("gallery");const draft="Fictional acceptance feedback: gallery and private guide verified.";await reviewer.getByLabel("Comments or suggestions",{exact:true}).fill(draft);
    await fetch(fixture+"/_fixture/fail-next-feedback");await reviewer.getByRole("button",{name:"Submit feedback",exact:true}).click();await reviewer.getByRole("alert").filter({hasText:/could not be saved/}).waitFor();assert.equal(await reviewer.getByLabel("Comments or suggestions").inputValue(),draft);
    await reviewer.getByRole("button",{name:"Submit feedback",exact:true}).click();await reviewer.getByRole("status").filter({hasText:"Feedback saved."}).waitFor();await reviewer.getByText(draft,{exact:true}).waitFor();
    await reviewer.reload();await reviewer.getByRole("button",{name:"Feedback",exact:true}).click();await reviewer.getByText(draft,{exact:true}).waitFor();
    await reviewer.screenshot({path:output+"/feedback-mobile.png",fullPage:true});
    const own=await(await api("/api/admin/verification-preview/feedback","other")).json();assert.equal(own.total,1);assert.equal(own.rows[0].reviewer,"Fictional other reviewer");assert.equal(own.rows[0].section,"gallery");assert.ok(Date.parse(own.rows[0].createdAt));
    assert.equal((await(await api("/api/admin/verification-preview/feedback","fatima")).json()).total,0);
    const collision={id:own.rows[0].id,section:"gallery",comment:draft};assert.equal((await api("/api/admin/verification-preview/feedback","fatima",{method:"POST",body:JSON.stringify(collision)})).status,409);
    assert.equal((await api("/api/admin/verification-preview/feedback","other",{method:"POST",body:JSON.stringify(collision)})).status,200);
    await owner.getByRole("button",{name:"Feedback",exact:true}).click();await owner.getByRole("heading",{name:"All feedback",exact:true}).waitFor();await owner.getByText(draft,{exact:true}).waitFor();
    for(let n=0;n<26;n++)assert.equal((await api("/api/admin/verification-preview/feedback","owner",{method:"POST",body:JSON.stringify({id:crypto.randomUUID(),section:"reports",comment:`Fictional pagination ${n}`})})).status,200);
    await owner.reload();await owner.getByRole("button",{name:"Feedback",exact:true}).click();await owner.getByRole("navigation",{name:"Feedback pages"}).waitFor();await owner.getByRole("navigation",{name:"Feedback pages"}).getByRole("button",{name:"Next",exact:true}).click();await owner.getByText("2 of 2",{exact:true}).waitFor();
    assert.equal((await(await api("/api/admin/verification-preview/feedback?page=2","owner")).json()).rows.length,2);
    await owner.setViewportSize({width:390,height:844});await owner.getByRole("button",{name:"Settings",exact:true}).click();await preview.waitFor();assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await owner.screenshot({path:output+"/owner-access-mobile.png",fullPage:true});
    assert.equal((await configure("preview",false)).status,200);assert.equal((await api(resource+"gallery.zip","other")).status,403);assert.equal((await api("/api/admin/verification-preview/feedback","other")).status,403);
    const rowsAfter=await(await fetch(fixture+"/rest/v1/staff_profiles",{headers:{apikey:"fictional-local-fixture-service-key"}})).json();assert.deepEqual(rowsAfter,rowsBefore);
    const summaryAfter=await(await fetch(fixture+"/_fixture/summary")).json();assert.equal(summaryAfter.bookings,0);assert.deepEqual(summaryAfter.reports,summaryBefore.reports);assert.equal(summaryAfter.objects,summaryBefore.objects);
    assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,coverage:"Actual owner checkbox grant/revoke/persistence; preview/genuine independence; authenticated resources/hash/74 images/anchor/PDF/ZIP; four tabs; feedback failure/retry/idempotency/privacy/pagination/owner retrieval; desktop/mobile; roles/bookings/reports/storage unchanged",screenshots:output}));
  }finally{for(const c of contexts)await c.close();await browser.close();await configure("preview",false);await configure("live",false);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
