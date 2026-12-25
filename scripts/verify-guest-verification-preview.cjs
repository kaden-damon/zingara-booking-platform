/* eslint-disable @typescript-eslint/no-require-imports -- Actual local Next/SQL customer journey; only fictional records. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const base="http://127.0.0.1:4197",fixture="http://127.0.0.1:4591";
async function run(){
  const output=path.resolve("local-evidence/guest-verification-preview");fs.mkdirSync(output,{recursive:true});
  const session=await(await fetch(fixture+"/_fixture/session?reviewer=owner")).json();
  const browser=await chromium.launch({headless:true,executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  const manifest=[];let checks=0;
  try{
    for(const [device,width,height]of [["desktop",1440,1000],["mobile",390,844]]){
      const context=await browser.newContext({viewport:{width,height},reducedMotion:"reduce"});
      await context.addInitScript(value=>localStorage.setItem("sb-127-auth-token",JSON.stringify(value)),session);
      const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
      await page.goto(base+"/admin/verification-preview");await page.getByRole("button",{name:"Verify a Booking",exact:true}).click();
      async function choose(reference){
        const picker=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^Fictional booking$/})});
        if(!await picker.evaluate(e=>e.open))await picker.locator("summary").click();
        await picker.getByRole("combobox").selectOption(reference);
        await picker.locator("summary").click();
      }
      async function send(){
        await page.getByRole("button",{name:"Send code",exact:true}).click();
        return (await page.getByText(/Private preview code:/).textContent()).match(/\b\d{6}\b/)[0];
      }
      async function confirm(code){await page.getByLabel("Verification code",{exact:true}).fill(code);await page.getByRole("button",{name:"Verify booking",exact:true}).click();}
      async function badges(expected){
        await page.locator("[data-state]").waitFor();
        const actual=await page.locator("[data-verification-badge]").allTextContents();assert.deepEqual(actual,expected);checks++;
      }
      async function capture(name,label){
        await page.evaluate(()=>{window.scrollTo(0,0);return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));checks++;
        const filename=name+"-"+device+".png";await page.screenshot({path:path.join(output,filename),fullPage:true});
        manifest.push({state:label,device,file:filename});
      }
      await capture("01-initial","Initial booking verification");
      await choose("PREVIEW-PAID-CPT");const code=await send();await capture("02-code-entry","Email verification code entry");
      await confirm(code);await badges(["Booking Verified","Ticket Verified","Payment Verified"]);await capture("03-fully-paid","Verified fully paid booking");
      await choose("PREVIEW-DEPOSIT-JHB");await confirm(await send());await badges(["Booking Verified","Ticket Verified","Payment Verified","Balance Outstanding"]);
      assert.match(await page.locator("[data-state]").textContent(),/recorded deposit|booking agreement/);await capture("04-deposit","Verified deposit-paid booking");
      await choose("PREVIEW-COMP-CPT");await confirm(await send());await badges(["Booking Verified","Ticket Verified"]);
      await page.getByText("Complimentary booking.",{exact:true}).waitFor();await capture("05-complimentary","Genuine complimentary booking");
      await choose("PREVIEW-PAID-JHB");const right=await send();await confirm(right==="000000"?"111111":"000000");
      await page.getByRole("alert").filter({hasText:"Unable to Verify"}).waitFor();assert.equal(await page.locator("[data-state]").count(),0);checks++;
      await capture("06-unable","Unable to verify");
      await choose("PREVIEW-CANCELLED-CPT");await confirm(await send());await badges(["Booking Verified","Payment Verified","Ticket Cancelled"]);await capture("07-cancelled","Cancelled ticket");
      await choose("PREVIEW-USED-JHB");await confirm(await send());await badges(["Booking Verified","Payment Verified","Ticket Already Used"]);await capture("07b-used","Previously used ticket");
      await page.getByRole("button",{name:"Report a Scam",exact:true}).click();await page.getByLabel("Your email",{exact:true}).waitFor();
      await capture("08-report-form","Report a Scam form");
      await page.getByLabel("Your name",{exact:true}).fill("Avery Example");await page.getByLabel("Your email",{exact:true}).fill("avery@example.invalid");
      await page.getByLabel("What happened?",{exact:true}).fill("Fictional private preview submission. No real customer, payment or external complaint.");
      await page.getByLabel("I understand that a report does not verify a booking, guarantee admission or establish fraud.").check();
      await page.getByRole("button",{name:"Submit report",exact:true}).click();await page.getByRole("heading",{name:"Report Received",exact:true}).waitFor();
      await capture("09-submission","Successful scam report submission");
      // A record-read failure after OTP consumption must recover using the existing session.
      await page.getByRole("button",{name:"Back to verification",exact:true}).click();await choose("PREVIEW-PAID-CPT");
      const recoveryCode=await send();let failed=false;
      await page.route("**/api/admin/verification-preview",async route=>{
        const body=route.request().postDataJSON();
        if(!failed&&body.action==="verify"){failed=true;await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Verification is temporarily unavailable."})});}
        else await route.continue();
      });
      await confirm(recoveryCode);await page.getByRole("button",{name:"Retry verification",exact:true}).waitFor();assert.equal(failed,true);checks++;
      await page.getByRole("button",{name:"Retry verification",exact:true}).click();await badges(["Booking Verified","Ticket Verified","Payment Verified"]);
      assert.deepEqual(errors,[]);await context.close();
    }
    fs.writeFileSync(path.join(output,"manifest.json"),JSON.stringify(manifest,null,2));
    const states=[...new Set(manifest.map(item=>item.state))];
    const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Booking &amp; Ticket Verification</title><style>
      *{box-sizing:border-box}body{margin:0;background:#09090b;color:#fafafa;font:15px/1.5 Arial,sans-serif;letter-spacing:0}header,main{max-width:1360px;margin:auto;padding:28px}h1{font:32px Georgia,serif;margin:0 0 8px}h2{font-size:20px;margin:0 0 16px}p{color:#a1a1aa}nav{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px}a{color:#ffdf20;text-underline-offset:4px}section{border-top:1px solid #27272a;padding:28px 0;scroll-margin-top:20px}.pair{display:grid;grid-template-columns:minmax(0,3fr) minmax(240px,1fr);gap:24px;align-items:start}figure{margin:0;min-width:0}figcaption{color:#a1a1aa;margin-bottom:10px}img{width:100%;height:auto;border:1px solid #27272a;border-radius:8px}footer{padding:20px 0;color:#a1a1aa}@media(max-width:700px){header,main{padding:20px}.pair{grid-template-columns:1fr}h1{font-size:28px}}
      </style><header><h1>Booking &amp; Ticket Verification</h1><p>Private management preview. Fictional records only. Public access and notifications remain off.</p><p>Booking authenticity, recorded payment and admission are shown separately. Complimentary bookings do not imply a payment was made.</p><nav>${states.map((state,i)=>`<a href="#state-${i}">${state}</a>`).join("")}</nav></header><main>${states.map((state,i)=>`<section id="state-${i}"><h2>${i+1}. ${state}</h2><div class="pair">${manifest.filter(item=>item.state===state).map(item=>`<figure><figcaption>${item.device==="desktop"?"Desktop":"Mobile"}</figcaption><a href="${item.file}"><img src="${item.file}" alt="${state}, ${item.device}" loading="lazy"></a></figure>`).join("")}</div></section>`).join("")}<footer>These screenshots were captured from the actual private-preview application using isolated fictional records. No customer emails, payments or check-ins were performed.</footer></main></html>`;
    fs.writeFileSync(path.join(output,"index.html"),html);
    const zip=new(require("jszip"))();for(const item of manifest)zip.file(item.file,fs.readFileSync(path.join(output,item.file)));
    zip.file("index.html",html);zip.file("manifest.json",JSON.stringify(manifest,null,2));
    fs.writeFileSync(path.join(output,"Booking-Ticket-Verification-Preview.zip"),await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"}));
    console.log(JSON.stringify({passed:true,checks,screenshots:manifest.length,fictionalOnly:true,realEmails:0,realPayments:0},null,2));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
