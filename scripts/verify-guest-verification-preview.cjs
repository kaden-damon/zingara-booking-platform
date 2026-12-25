/* eslint-disable @typescript-eslint/no-require-imports -- Actual local Next/SQL journey; fictional records, never Production. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const base="http://127.0.0.1:4197",fixture="http://127.0.0.1:4591";
async function run(){
  const output=path.resolve(process.env.PREVIEW_OUTPUT_DIR||"local-evidence/guest-verification-refined");fs.mkdirSync(output,{recursive:true});
  const session=await(await fetch(fixture+"/_fixture/session?reviewer=owner")).json();
  const browser=await chromium.launch({headless:true,executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  const manifest=[];let checks=0;
  try{
    for(const [device,width,height]of [["desktop",1440,1000],["mobile",390,844]]){
      const context=await browser.newContext({viewport:{width,height},reducedMotion:"reduce"});
      await context.addInitScript(value=>localStorage.setItem("sb-127-auth-token",JSON.stringify(value)),session);
      const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
      await page.goto(base+"/admin/verification-preview");await page.getByRole("button",{name:"Verify a Booking",exact:true}).click();
      const guest=page.locator("[data-guest-verification]");
      async function choose(reference){
        const picker=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^Fictional booking$/})});
        if(!await picker.evaluate(e=>e.open))await picker.locator("summary").click();
        await picker.getByRole("combobox").selectOption(reference);await picker.locator("summary").click();
      }
      async function send(){
        await guest.getByRole("button",{name:"Send code",exact:true}).click();
        await guest.getByRole("heading",{name:"Enter Verification Code",exact:true}).waitFor();checks++;
        return (await page.getByText(/Private preview code:/).textContent()).match(/\b\d{6}\b/)[0];
      }
      async function confirm(code){await guest.getByLabel("Verification code",{exact:true}).fill(code);await guest.getByRole("button",{name:"Verify",exact:true}).click();}
      async function capture(name,label){
        await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.equal(await guest.locator("h1").count(),1);checks+=2;
        const filename=name+"-"+device+".png";await page.screenshot({path:path.join(output,filename),fullPage:true});manifest.push({state:label,device,file:filename});
      }
      await guest.getByRole("heading",{name:"Verify Your Booking",exact:true}).waitFor();await capture("01-initial","Initial verification");
      await choose("PREVIEW-PAID-CPT");await send();await capture("02-code-entry","Enter Verification Code");
      await guest.getByRole("button",{name:"Back",exact:true}).click();assert.equal(await guest.getByLabel("Booking reference").inputValue(),"PREVIEW-PAID-CPT");checks++;
      const gold=await guest.getByRole("button",{name:"Send code",exact:true}).evaluate(e=>{const c=document.createElement("canvas").getContext("2d");c.fillStyle=getComputedStyle(e).backgroundColor;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data]});
      assert.deepEqual(gold,[255,210,48,255]);checks++;
      const fixtures=await(await fetch(base+"/api/admin/verification-preview",{headers:{Authorization:`Bearer ${session.access_token}`}})).json();
      const names={paid:"Fully paid",deposit:"Deposit paid",comp:"Complimentary",cancelled:"Cancelled ticket",used:"Previously used ticket",review:"Requires review",corporate:"Corporate",buyout:"Buyout",dineplan:"Dineplan",unpaid:"Payment outstanding",refunded:"Refunded",expired:"Past performance"};
      for(const f of fixtures.fixtures){
        await choose(f.reference);await confirm(await send());const result=guest.locator("[data-state]");await result.waitFor();
        const scenario=f.key.split("-")[1],venue=f.venue==="cape-town"?"Cape Town":"Johannesburg";
        const title=scenario==="cancelled"?"Ticket Cancelled":scenario==="used"?"Ticket Already Used":["review","refunded","expired"].includes(scenario)?"Unable to Verify":"Booking Verified";
        await guest.getByRole("heading",{name:title,exact:true}).waitFor();
        const badges=await result.locator("[data-verification-badge]").allTextContents();
        assert.ok(!badges.includes(title));
        assert.equal(badges.includes("Payment Verified"),!["comp","review","refunded","unpaid"].includes(scenario));
        assert.equal(badges.includes("Ticket Verified"),!["cancelled","used","review","refunded","expired"].includes(scenario));
        assert.equal(badges.includes("Balance Outstanding"),["deposit","unpaid"].includes(scenario));checks+=4;
        await result.getByText("Paid",{exact:true}).waitFor();await result.getByText("Balance Due",{exact:true}).waitFor();
        if(scenario==="deposit")assert.match(await result.textContent(),/booking agreement.*admission/);
        if(scenario==="comp")await result.getByText("Complimentary booking.",{exact:true}).waitFor();
        await capture("result-"+f.key,venue+" · "+names[scenario]);
      }
      await choose("PREVIEW-PAID-JHB");const right=await send();await confirm(right==="000000"?"111111":"000000");
      await guest.getByRole("heading",{name:"Unable to Verify",exact:true}).waitFor();await guest.getByRole("alert").waitFor();assert.equal(await guest.locator("[data-state]").count(),0);checks++;
      await capture("03-unable","Incorrect verification code");
      await confirm(right);await guest.locator('[data-state="verified"]').waitFor();
      await guest.getByText("Check another ticket",{exact:true}).click();await capture("04-ticket-code","Check another ticket");
      await guest.getByLabel("Ticket code",{exact:true}).fill("NOT-THIS-BOOKING");await guest.getByRole("button",{name:"Check ticket",exact:true}).click();
      await guest.getByRole("heading",{name:"Unable to Verify",exact:true}).waitFor();
      assert.equal(await guest.getByText("Ticket Verified",{exact:true}).count(),0);checks++;
      await capture("05-invalid-ticket","Unmatched ticket");
      await guest.getByRole("button",{name:"Report a Scam",exact:true}).click();await guest.getByLabel("Your email",{exact:true}).waitFor();
      await capture("06-report-form","Report a Scam");
      await guest.getByLabel("Your name",{exact:true}).fill("Avery Example");await guest.getByLabel("Your email",{exact:true}).fill("avery@example.invalid");
      await guest.getByLabel("What happened?",{exact:true}).fill("Fictional private preview submission. No real customer, payment or external complaint.");
      await guest.getByText("Contact and payment details (optional)",{exact:true}).click();
      await guest.getByLabel("Website or listing",{exact:true}).fill("https://fictional-listing.example.invalid");
      await guest.getByLabel("Amount paid (R)",{exact:true}).fill("1500.00");await capture("07-optional","Optional report details");
      await guest.getByText("Privacy and safety",{exact:true}).click();await capture("08-privacy","Privacy and safety notice");
      await guest.getByText("Privacy and safety",{exact:true}).click();await guest.getByText("Contact and payment details (optional)",{exact:true}).click();
      await guest.locator("summary").filter({hasText:/^Supporting images \(optional\)$/}).click();
      await guest.getByLabel("Supporting images (optional)").setInputFiles(path.resolve("local-evidence/preview/fictional-evidence.png"));
      await capture("09-evidence","Supporting images");
      await guest.getByLabel("I understand that a report does not verify a booking, guarantee admission or establish fraud.").check();
      let uploadFailed=false;await page.route("**/api/admin/scam-reports/submit?upload=true",async route=>{
        if(!uploadFailed){uploadFailed=true;await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Temporary upload failure"})});}else await route.continue();
      });
      await guest.getByRole("button",{name:"Submit report",exact:true}).click();await guest.getByRole("button",{name:"Retry images",exact:true}).waitFor();
      await capture("10-upload-retry","Saved report, image retry");
      await guest.getByRole("button",{name:"Retry images",exact:true}).click();await guest.getByRole("heading",{name:"Report Received",exact:true}).waitFor();
      const reference=(await guest.getByRole("status").textContent()).match(/SCAM-\d{6,}/)[0];
      assert.match(await guest.getByRole("status").textContent(),/guarantee recovery.*Contact your bank/);checks++;
      await capture("11-submission","Report Received");
      const reports=await(await fetch(base+"/api/admin/scam-reports?dataset=preview&search="+reference,{headers:{Authorization:`Bearer ${session.access_token}`}})).json();
      assert.equal(reports.total,1);const details=await(await fetch(base+"/api/admin/scam-reports?dataset=preview&id="+reports.rows[0].id,{headers:{Authorization:`Bearer ${session.access_token}`}})).json();assert.equal(details.evidence.length,1);checks+=2;
      await guest.getByRole("button",{name:"Back",exact:true}).click();await choose("PREVIEW-PAID-CPT");const recovery=await send();let failed=false;
      await page.route("**/api/admin/verification-preview",async route=>{
        if(!failed&&route.request().postDataJSON().action==="verify"){failed=true;await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Verification is temporarily unavailable."})});}else await route.continue();
      });
      await confirm(recovery);await guest.getByRole("button",{name:"Retry verification",exact:true}).waitFor();assert.equal(await guest.locator("[data-state]").count(),0);checks++;
      await capture("12-record-retry","Verification retry");
      await guest.getByRole("button",{name:"Retry verification",exact:true}).click();await guest.locator('[data-state="verified"]').waitFor();
      await guest.getByRole("button",{name:"Back",exact:true}).click();await guest.getByRole("heading",{name:"Verify Your Booking",exact:true}).waitFor();checks++;
      assert.equal((await context.request.post(base+"/api/admin/verification-preview",{headers:{Authorization:`Bearer ${session.access_token}`,Origin:base},data:{action:"verify"}})).status(),401);checks++;
      await confirm(await send());await guest.locator('[data-state="verified"]').waitFor();assert.equal(await guest.getByText("Ticket Verified",{exact:true}).count(),0);checks++;
      assert.deepEqual(errors,[]);await context.close();
    }
    const email=await(await fetch(base+"/api/admin/verification-module?templates=true",{headers:{Authorization:`Bearer ${session.access_token}`}})).json();assert.equal(email.sent,false);
    fs.writeFileSync(path.join(output,"verification-code-email.html"),email.templates[0].html);
    const emailPage=await browser.newPage();await emailPage.setContent(email.templates[0].html);
    assert.equal(await emailPage.locator('[data-verification-pin="true"]').textContent(),"123456");
    for(const[device,width,height]of[["desktop",1440,1000],["mobile",390,844]]){
      await emailPage.setViewportSize({width,height});await emailPage.locator('img[alt="Zingara seal"]').evaluate(e=>e.decode());
      assert.ok(await emailPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));checks++;
      const filename="13-code-email-"+device+".png";await emailPage.screenshot({path:path.join(output,filename),fullPage:true});manifest.push({state:"Verification code email",device,file:filename});
    }
    await emailPage.close();fs.writeFileSync(path.join(output,"manifest.json"),JSON.stringify(manifest,null,2));
    const states=[...new Set(manifest.map(item=>item.state))];
    const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Booking &amp; Ticket Verification</title><style>*{box-sizing:border-box}body{margin:0;background:#09090b;color:#fafafa;font:15px/1.5 Arial,sans-serif;letter-spacing:0}header,main{max-width:1360px;margin:auto;padding:28px}h1{font:30px Georgia,serif;margin:0 0 8px}h2{font-size:20px;margin:0 0 16px}p{color:#a1a1aa}nav{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px}a{color:#ffd230;text-underline-offset:4px}section{border-top:1px solid #27272a;padding:24px 0;scroll-margin-top:20px}.pair{display:grid;grid-template-columns:minmax(0,3fr) minmax(240px,1fr);gap:24px;align-items:start}figure{margin:0;min-width:0}figcaption{color:#a1a1aa;margin-bottom:10px}img{width:100%;height:auto;border:1px solid #27272a;border-radius:8px}footer{padding:20px 0;color:#a1a1aa}@media(max-width:700px){header,main{padding:20px}.pair{grid-template-columns:1fr}h1{font-size:26px}}</style><header><h1>Booking &amp; Ticket Verification</h1><p>Private preview. Fictional records and code only. Public access and notifications remain off.</p><nav>${states.map((state,i)=>`<a href="#state-${i}">${state}</a>`).join("")}</nav></header><main>${states.map((state,i)=>`<section id="state-${i}"><h2>${state}</h2><div class="pair">${manifest.filter(item=>item.state===state).map(item=>`<figure><figcaption>${item.device==="desktop"?"Desktop":"Mobile"}</figcaption><a href="${item.file}"><img src="${item.file}" alt="${state}, ${item.device}" loading="lazy"></a></figure>`).join("")}</div></section>`).join("")}<footer>Actual rendered screens. No customer payments, check-ins or genuine authentication records created. The email image uses the existing renderer with a fictional PIN.</footer></main></html>`;
    fs.writeFileSync(path.join(output,"index.html"),html);const zip=new(require("jszip"))();
    for(const item of manifest)zip.file(item.file,fs.readFileSync(path.join(output,item.file)));
    zip.file("index.html",html);zip.file("manifest.json",JSON.stringify(manifest,null,2));zip.file("verification-code-email.html",email.templates[0].html);
    fs.writeFileSync(path.join(output,"Booking-Ticket-Verification-Preview.zip"),await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"}));
    console.log(JSON.stringify({passed:true,checks,screenshots:manifest.length,fictionalOnly:true,realEmails:0,realPayments:0,output},null,2));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
