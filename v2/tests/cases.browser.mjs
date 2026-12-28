import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {TOTP} from 'otpauth';
import {execFileSync} from 'node:child_process';
import JSZip from 'jszip';
import {api} from './qa-browser.mjs';
import {reportCheck} from './scam.browser.mjs';
import {staffMaintenanceCheck} from './maintenance.browser.mjs';

const root='/api/admin/scam-reports';
const origin='http://localhost:4270';
const post=(page,data,path=root)=>api(page.context(),path,{method:'POST',headers:{origin},data});
async function lockHandoff(owner,staff,qa,foreign){
  const path='/api/bookings/locks';
  const editor=randomUUID();
  const {ref}=qa.prepare(`SELECT b.ref FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.archived=0 AND b.status='confirmed' AND s.venue='cape-town' ORDER BY b.imported,b.id DESC LIMIT 1`).get();
  assert.equal((await post(staff,{ref:foreign,editor,action:'acquire'},path)).status(),403);
  async function act(action,data={}){
    const result=await post(staff,{ref,editor,action,...data},path);
    assert.equal(result.status(),200);
    const body=await result.json();
    assert.equal(JSON.stringify(body).includes(editor),false);
    return body;
  }
  const first=await act('acquire');
  assert.equal(first.status,'acquired');
  const lockId=first.lock.id;
  await owner.goto('/bookings?selected='+ref+'&q='+ref);
  const drawer=owner.getByRole('dialog',{name:'Booking details'});
  const button=name=>drawer.getByRole('button',{name,exact:true});
  await button('Edit details').click();
  await button('Request Takeover').click();
  await drawer.getByText('Takeover Pending').waitFor();
  const field=drawer.getByRole('textbox',{name:'Operational notes'});
  assert.equal(await field.isDisabled(),true);
  let held=await act('heartbeat',{lockId});
  assert.ok(held.lock.takeoverId);
  assert.equal((await act('decline-takeover',{lockId,takeoverId:held.lock.takeoverId})).status,'declined');
  await button('Check access').click();
  await button('Request Takeover').click();
  await drawer.getByText('Takeover Pending').waitFor();
  held=await act('heartbeat',{lockId});
  assert.equal((await act('accept-takeover',{lockId,takeoverId:held.lock.takeoverId})).status,'accepted');
  await button('Check access').click();
  await field.fill('Unsaved draft for access check');
  assert.equal((await act('heartbeat',{lockId})).status,'blocked');
  const released=owner.waitForResponse(r=>r.url()===origin+path&&r.request().postDataJSON()?.action==='release');
  await drawer.getByRole('form',{name:'Edit booking details'}).getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await released).status(),200);
  const reopened=await act('acquire');
  assert.equal(reopened.status,'acquired');
  assert.equal((await act('release',{lockId:reopened.lock.id})).status,'released');
  console.log('Editor handoff passed. Foreign venue denied, decline, transfer, old holder blocked, release and reacquisition.');
}
async function attachment(page,name){
  const event=page.waitForEvent('download');
  await page.getByRole('button',{name,exact:true}).click();
  const file=await event;
  try{return await readFile(await file.path())}finally{await file.delete()}
}
export async function caseCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const before=()=>qa.prepare('SELECT sum(total),sum(balance),sum(paid),(SELECT count(*) FROM tickets),(SELECT count(*) FROM receipts),(SELECT count(*) FROM outbox) FROM bookings').get();
  const baseline=before();
  for(const path of ['/api/scam-reports','/api/verify'])assert.equal((await post(page,{},path)).status(),503);
  assert.equal((await page.goto('/verify')).status(),404);
  const result=await page.goto('/settings#scam-access');
  assert.equal(result.headers()['x-z2-qa'],'1');
  const box=page.getByRole('checkbox',{name:'Preview Access · Owner'});
  const grants=actor=>actor.getByRole('button',{name:'Preview access',exact:true}).click();
  await grants(page);
  await box.waitFor();
  if(!await box.isChecked()){
    assert.equal((await post(page,{action:'list'})).status(),403);
    const change=page.waitForResponse(r=>r.url()===origin+root&&r.request().method()==='POST');
    await box.click();
    assert.equal((await change).status(),200);
    await page.reload();
    await grants(page);
  }
  assert.ok(await box.isChecked());
  assert.ok(await box.isDisabled());
  await page.keyboard.press('Escape');
  assert.equal((await post(page,{action:'list',dataset:'live'})).status(),403);
  assert.equal((await post(page,{action:'grant',target:'owner',granted:false,version:2,revision:1})).status(),403);
  assert.equal((await post(page,{action:'list'},root+'?dataset=live')).status(),403);
  await page.getByRole('button',{name:'Clear expired verification sessions'}).click();
  await page.getByText('Removed 0 sessions and 0 challenges expired for more than 24 hours.').waitFor();
  const reference=await reportCheck(page,qa);
  const {id}=qa.prepare('SELECT id FROM scam_reports WHERE reference=?').get(reference);
  const {id:evidence,sha256}=qa.prepare('SELECT id,sha256 FROM scam_evidence WHERE report_id=?').get(id);
  const activity=()=>qa.prepare('SELECT action FROM scam_activity WHERE report_id=? ORDER BY id').all(id).map(r=>r.action);
  const first=activity();
  assert.deepEqual(first,['report-submitted','alert-withheld','evidence-added']);
  for(const path of [root+'/evidence?id='+evidence,root+'/export?id='+id]){
    assert.equal((await api(page.context(),path,{method:'HEAD'})).status(),405);
    assert.equal((await api(page.context(),path+'&dataset=live')).status(),403);
  }
  assert.deepEqual(first,activity());
  const btn=name=>page.getByRole('button',{name,exact:true});
  const choose=()=>page.getByRole('button',{name:new RegExp(reference)}).click();
  const details=page.getByRole('region',{name:'Report details'});
  const note=details.getByLabel('Internal note');
  const fold=name=>details.locator('summary').filter({hasText:name}).click();
  await page.getByLabel('Search reports').fill(reference);
  await choose();
  await details.getByText('case@example.invalid').waitFor();
  const image=details.getByAltText('Submitted evidence 1');
  await image.waitFor();
  assert.equal(await image.evaluate(async i=>{await i.decode();return i.naturalWidth}),40);
  assert.equal((await attachment(page,'Download image 1')).readUint32BE(0),0x89504e47);
  await fold('Advanced Options');
  await btn('Preview alert').click();
  const preview=details.getByRole('region',{name:'Alert preview'});
  await preview.getByText('New scam report: '+reference).waitFor();
  assert.doesNotMatch(await preview.innerText(),/example.invalid|550|EFT/);
  assert.equal(await details.locator('a[href^="http"]').count(),0);
  await details.getByLabel('Keep this report and evidence').check();
  await note.fill('Retained draft after stale edit');
  const edit={action:'save',id,revision:1,legalHold:false,note:'First reviewer'};
  const concurrent=await Promise.all([post(page,edit),post(page,edit)]);
  assert.deepEqual(concurrent.map(r=>r.status()).sort(),[200,409]);
  await btn('Save Changes').click();
  await btn('Reload report').click();
  await note.waitFor();
  assert.equal(await note.inputValue(),'Retained draft after stale edit');
  await btn('Save Changes').click();
  await details.getByText('Legal hold',{exact:true}).waitFor();
  await btn('Mark as Reviewed').click();
  await page.getByText('Report reviewed.',{exact:true}).waitFor();
  await page.getByText('No reports match these filters.').waitFor();
  await btn('Reviewed').click();
  await choose();
  await details.getByAltText('Submitted evidence 1').waitFor();
  await fold('History');
  for(const text of ['Legal hold applied','First reviewer','Retained draft after stale edit','Marked as reviewed','Alert withheld','Image downloaded'])
    await details.getByText(text,{exact:true}).waitFor();
  await fold('Advanced Options');
  const archive=await JSZip.loadAsync(await attachment(page,'Download report'),{checkCRC32:true});
  const record=JSON.parse(await archive.file('report.json').async('string'));
  assert.equal(record.reference,reference);
  assert.ok(record.reviewed_at&&record.closed_at&&record.legal_hold);
  const history=JSON.parse(await archive.file('activity-history.json').async('string'));
  assert.equal(history.filter(e=>e.note==='First reviewer').length,1);
  assert.equal(createHash('sha256').update(await archive.file(evidence+'/source.bin').async('nodebuffer')).digest('hex'),sha256);
  assert.equal(activity().at(-1),'case-exported');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.setViewportSize({width:1392,height:950});
  const body={contactEmail:'related@example.invalid',description:'Fictional related report',website:'https://listing.example.invalid',
    acknowledged:true,submissionKey:randomUUID()};
  const raced=await Promise.all([post(page,body,root+'/submit'),post(page,body,root+'/submit')]);
  assert.ok(raced.every(r=>r.status()===200));
  const [a,b]=await Promise.all(raced.map(r=>r.json()));
  assert.equal(a.id,b.id);
  await btn('All').click();
  await page.getByRole('button',{name:new RegExp(reference)}).getByText(/possible match/).waitFor();
  await reviewerAccess(page,qa,id,evidence);
  assert.deepEqual(before(),baseline);
  console.log('Private intake, lost responses, scoped access, image and ZIP integrity, held alert, two writers, related cases, notes, review and history passed');
}
export async function caseRestart(page,qa){
  const row=qa.prepare("SELECT id,reference,reviewed_at,closed_at FROM scam_reports WHERE legal_hold=1 AND reviewed_at IS NOT NULL ORDER BY rowid DESC LIMIT 1").get();
  assert.ok(row);
  await page.goto('/scam-reports');
  await page.getByRole('button',{name:'Reviewed',exact:true}).click();
  await page.getByRole('button',{name:new RegExp(row.reference)}).click();
  await page.getByAltText('Submitted evidence 1').waitFor();
  await page.getByText('Legal hold',{exact:true}).waitFor();
  await page.locator('summary').filter({hasText:'History'}).click();
  await page.getByText('Report downloaded',{exact:true}).first().waitFor();
  assert.equal(row.reviewed_at,row.closed_at);
  console.log('Restart passed for explicit grants, image, legal hold, review evidence and export history');
}

async function reviewerAccess(owner,qa,id,evidence){
  const target='case-'+randomUUID().slice(0,8);
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(String(qa.prepare('PRAGMA database_list').get()?.file).endsWith('/.state/qa.sqlite'));
  const context=await owner.context().browser().newContext({baseURL:origin});
  const auth=cmd=>execFileSync(process.execPath,['--import','tsx','scripts/auth.mjs',cmd,target],{stdio:'pipe'});
  const page=await context.newPage();
  let created=false;
  try{
    assert.equal((await api(context,root+'/evidence?id='+evidence)).status(),401);
    auth('create-reviewer');created=true;
    const login=JSON.parse(await readFile('.state/qa-auth-'+target+'.json','utf8'));
    const start=await post(page,{action:'start',...login},'/api/auth');
    assert.ok(start.ok());
    const first=await start.json();
    assert.equal(first.step,'enrol');
    const password=randomUUID(),otp=new TOTP({secret:first.secret});
    const session=await post(page,{action:'verify',code:otp.generate(),password},'/api/auth');
    assert.ok(session.ok());
    const open=()=>post(page,{action:'open',id});
    assert.equal((await open()).status(),403);
    if(qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='quote_actions'").get()){
      const {ref,version}=qa.prepare("SELECT ref,version FROM quote_actions WHERE action='accept' LIMIT 1").get();
      for(const view of ['staff','guest']){
        const response=await api(context,'/api/quotes?'+new URLSearchParams({ref,version:String(version),view}));
        assert.equal(response.status(),view==='guest'?404:403);
      }
      assert.equal((await post(page,{action:'accept',request:randomUUID(),ref,version},'/api/quotes')).status(),404);
      assert.equal((await post(page,{action:'request-invoice',request:randomUUID(),ref,version},'/api/quotes')).status(),403);
      await page.goto('/book/quotation?ref='+ref+'&version='+version);
      await page.getByRole('heading',{name:'Quotation unavailable'}).waitFor();
      console.log('Second account denied quotation, both PDFs, acceptance and invoice request');
    }
    await staffMaintenanceCheck(owner,page,'guest');
    await owner.goto('/settings#scam-access');
    const toggle=async()=>{
      await owner.getByRole('button',{name:'Preview access',exact:true}).click();
      const saved=owner.waitForResponse(r=>r.url()===origin+root&&r.request().method()==='POST');
      await owner.getByRole('checkbox',{name:'Preview Access · '+target}).click();
      assert.equal((await saved).status(),200);
      await owner.reload();
    };
    await toggle();
    assert.equal((await open()).status(),401);
    await page.goto('/scam-reports');
    await page.waitForURL(origin+'/terms');
    await page.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Accept & Continue'}).click();
    await page.waitForURL(origin+'/scam-reports');
    assert.equal((await open()).status(),200);
    assert.equal((await post(page,{action:'list',dataset:'live'})).status(),403);
    assert.equal((await post(page,{action:'grant',target,granted:true})).status(),403);
    assert.equal((await post(page,{action:'alert',id})).status(),403);
    assert.equal((await post(page,{action:'clear-expired-sessions'})).status(),403);
    assert.equal((await api(context,root+'/evidence?id='+evidence+'&preview=true')).status(),200);
    await toggle();
    assert.equal((await open()).status(),403);
    for(const path of [root+'/export?id='+id,root+'/evidence?id='+evidence])
      for(const method of ['GET','HEAD'])assert.equal((await api(context,path,{method})).status(),403);
    assert.equal(qa.prepare('SELECT role FROM auth_accounts WHERE id=?').get(target).role,'reviewer');
    assert.equal(qa.prepare("SELECT count(*) n FROM events WHERE actor='owner' AND target=? AND action IN ('verification.preview-granted','verification.preview-revoked')").get(target).n,2);
    const permissions=async role=>{
      await owner.goto('/settings#staff');
      const select=owner.getByRole('combobox',{name:'Role · '+target});
      await select.selectOption(role);
      const form=owner.locator('form').filter({has:select});
      if(role)await form.getByRole('checkbox',{name:'Cape Town · '+target}).check();
      const result=owner.waitForResponse(r=>r.url()===origin+'/api/settings'&&r.request().method()==='POST');
      await form.getByRole('button').click();
      assert.equal((await result).status(),200);
      await owner.reload();assert.equal(await select.inputValue(),role);
    };
    await permissions('box-office');
    assert.equal((await open()).status(),401);
    const startAgain=await post(page,{action:'start',login:target,password},'/api/auth');
    assert.equal((await startAgain.json()).step,'challenge');
    const signIn=await post(page,{action:'verify',code:otp.generate({timestamp:Date.now()+30000}),password:''},'/api/auth');
    assert.equal(signIn.status(),200);
    await page.goto('/');
    await page.waitForURL(origin+'/bookings');
    const foreign=qa.prepare("SELECT b.ref,b.show_id FROM bookings b JOIN shows s ON s.id=b.show_id WHERE s.venue='johannesburg' LIMIT 1").get();
    assert.ok(foreign);
    await page.goto('/bookings?selected='+foreign.ref+'&q='+foreign.ref);
    await page.getByText('No matching bookings',{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.equal((await post(page,{action:'inspect',show:foreign.show_id,entry:foreign.ref},'/api/arrivals')).status(),403);
    for(const path of ['/api/settings','/api/bookings/payment','/api/admin/scam-reports'])
      assert.equal((await post(page,{},path)).status(),403);
    await lockHandoff(owner,page,qa,foreign.ref);
    await staffMaintenanceCheck(owner,page,'staff');
    await permissions('');
    assert.equal((await post(page,{},'/api/arrivals')).status(),401);
    console.log('Scoped role grant, session revocation, immediate venue denial, separate financial and preview restrictions passed');
    console.log('Fresh MFA reviewer, explicit grant, immutable role, grant audit and live-session revocation passed');
  }finally{
    await context.close();
    if(created)auth('disable');
  }
}
