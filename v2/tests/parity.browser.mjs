import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,realpathSync} from 'node:fs';
import {api} from './qa-browser.mjs';

function isolated(qa){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(existsSync('.state/isolated-qa')&&!existsSync('.state/preview.sqlite'));
  assert.equal(qa.prepare('PRAGMA database_list').get().file,realpathSync('.state/qa.sqlite'));
}
async function view(page,url){
  const response=await page.goto(url,{waitUntil:'networkidle'});
  assert.equal(response.headers()['x-z2-qa'],'1');
  assert.equal(response.status(),200);
  assert.equal(await page.getByText('We couldn’t open this page.').count(),0);
}

export async function directParity(page,qa,screen){
  isolated(qa);
  const candidates=qa.prepare(`SELECT s.id FROM shows s WHERE s.status='active' AND s.buyout=0 AND venue='cape-town'
    AND date>date('now','+10 days') AND date NOT LIKE '%-12-31' ORDER BY (SELECT coalesce(sum(guests),0) FROM bookings WHERE show_id=s.id AND archived=0),s.id DESC LIMIT 2`).all();
  const show=candidates[0]?.id;
  assert.ok(show);
  const send=async body=>{
    const result=await api(page.context(),'/api/customers',{method:'POST',headers:{origin:'http://localhost:4270'},
      data:{...body,request:randomUUID()}});
    assert.equal(result.status(),200);
    return result.json();
  };
  const base={action:'create',id:null,revision:0,venue:'cape-town'},suffix=randomUUID().slice(0,8);
  const company='Fictional Events '+suffix;
  const firm=await send({...base,tab:'companies',values:{legalName:company,tradingName:'',registrationNumber:'',vatNumber:'',
    billingEmail:'',phone:'',billingAddressLine1:'',billingAddressLine2:'',billingSuburb:'',billingCity:'',billingProvince:'',
    billingPostalCode:'',billingCountry:''}});
  const customer=await send({...base,tab:'customers',values:{name:'Ada Snow '+suffix,email:suffix+'@example.invalid',mobile:'',
    jobTitle:'',vip:'',dietary:'',notes:''}});
  await send({action:'link',tab:'customers',id:customer.id,revision:customer.revision,company:firm.id,companyRevision:firm.revision});
  await view(page,'/corporate?show='+show+'&q='+encodeURIComponent(company));
  const main=page.getByRole('main');
  const save=async name=>{
    const [r]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/corporate')&&r.request().method()==='POST'),
      main.getByRole('button',{name,exact:true}).click()]);
    const result=await r.json();
    assert.equal(r.status(),200,result.error);
    return result.ref;
  };
  async function contract(split){
    await main.locator('select[name=contact]').selectOption({index:1});
    for(const [name,value] of [['Guests','5'],['Golden Circle',split?'2':'5'],['Ticket total (R)','5000.01'],['Gratuity (R)','500']])
      await main.getByLabel(name,{exact:true}).fill(value);
    if(split)await main.getByLabel('Middle Ring',{exact:true}).fill('3');
    await main.locator('select[name=basis]').selectOption('invoice-outstanding');
    await main.locator('input[name=consent]').check();
    const ref=await save('Create Corporate booking');
    await page.waitForURL('**/corporate?ref='+ref);
    return ref;
  }
  if(process.argv.includes('attendance-parity')){
    assert.ok(candidates[1]?.id);
    await contract(true);
    await view(page,'/corporate?show='+candidates[1].id+'&q='+encodeURIComponent(company));
  }
  const ref=await contract(false);
  const initial=page.viewportSize();
  await page.setViewportSize({width:820,height:1050});
  await main.getByRole('button',{name:'Reduce guests'}).click();
  await main.getByLabel('New guest count').fill('3');
  await main.getByLabel('Reason for change').fill('Two withdrawals before cutoff');
  await main.getByRole('dialog',{name:'Reduce guests'}).getByRole('button',{name:'Save reduction'}).scrollIntoViewIfNeeded();
  await screen('direct-reduce');
  await save('Save reduction');
  await view(page,'/corporate?ref='+ref);
  await main.getByText('Refund review',{exact:true}).waitFor();
  const booking=qa.prepare('SELECT total,gratuity,guests,paid,balance FROM bookings WHERE ref=?').get(ref);
  assert.deepEqual([booking.total,booking.gratuity,booking.guests,booking.paid,booking.balance],[330001,30000,3,0,330001]);
  await page.setViewportSize({width:390,height:844});
  await view(page,'/payments?ref='+ref);
  await screen('direct-payments');
  await page.setViewportSize(initial);
  console.log('Fictional customer and company, Direct allocation, editor lease, reviewed guest reduction and payment readback passed.');
}

export async function reviewParity(page,qa,screen){
  isolated(qa);
  await view(page,'/communications/reviews/guest');
  assert.equal(await page.getByRole('link',{name:'Published reviews'}).count(),0);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Search destinations and actions'}).fill('reviews');
  await page.getByRole('listbox').getByText('My reviews',{exact:true}).waitFor();
  assert.equal(await page.getByRole('listbox').getByText('Published reviews').count(),0);
  await page.keyboard.press('Escape');
  const {seedReview}=await import('./review-fixture.ts');
  const {id,ref}=seedReview();
  await view(page,'/communications/reviews?id='+id);
  await page.locator('#review').waitFor();
  await screen('review-share');
  for(const native of [true,false]){
    await page.evaluate(useNative=>{
      const report=text=>{window.captured=text};
      Object.defineProperty(navigator,'share',{configurable:true,value:useNative?async data=>report(data.url):undefined});
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>report(value)}});
    },native);
    await page.getByRole('button',{name:'Share review'}).click();
    await page.getByText(native?'Shared':'Link copied',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.captured),'http://localhost:4270/communications/reviews?id='+id);
  }
  await page.locator('#review').getByRole('link',{name:'Close'}).click();
  await page.waitForURL('http://localhost:4270/communications/reviews');
  await view(page,'/payments?ref='+ref);
  await page.getByRole('button',{name:/^Saved checkout/}).click();
  await page.getByText('Link created.').waitFor();
  await page.getByRole('button',{name:'Revoke link'}).click();
  await page.getByText('Link revoked.').waitFor();
  await screen('manual-link');
  console.log('Guest shortcuts, scoped staff review, intercepted share and copy, original checkout amount and revocation passed.');
}

// Run after a fictional three-guest Standard checkout.
async function minimumParity(page,qa){
  const order=qa.prepare(`SELECT b.id,b.ref,b.show_id,b.total,b.paid,b.balance FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.imported=0 AND b.source='online' AND b.guests=3 AND b.zone='golden-circle' AND b.status='confirmed'
      AND s.venue='cape-town' AND NOT EXISTS(SELECT 1 FROM tables WHERE booking_id=b.id) ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(order);
  const show=order.show_id,ref=order.ref;
  const plan=async()=>(await api(page.context(),'/api/floor?show='+show)).json();
  const initial=await plan();
  assert.equal(initial.canApproveMinimum,true);
  const choices=initial.units.filter(t=>t.zone==='golden-circle'&&t.status==='available'&&t.max>0&&t.min===2&&!t.parent).slice(0,2);
  assert.equal(choices.length,2);
  const side=page.locator('aside'),button=name=>side.getByRole('button',{name,exact:true});
  await page.setViewportSize({width:820,height:1050});
  for(const release of [false,true]){
    await view(page,'/floor?show='+show+'&booking='+encodeURIComponent(ref));
    await button('Manual table set').click();
    if(!release){
      await side.getByRole('listbox',{name:'Booking tables'}).selectOption(choices.map(t=>String(t.id)));
      await side.getByText(/Below normal occupancy/).waitFor();
    }
    await button(release?'Release all tables':'Review table set').click();
    if(!release)await page.screenshot({animations:'disabled',path:'../local-evidence/qa-seating-approval.png'});
    const [saved,unlock]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST'),
      page.waitForResponse(r=>r.url().endsWith('/api/bookings/locks')&&r.request().postDataJSON()?.action==='release'),
      button(release?'Confirm release':'Save table set').click()
    ]);
    assert.equal(saved.status(),200);
    assert.equal(unlock.status(),200);
    const p=(await plan()).parties.find(p=>p.ref===ref);
    assert.equal(p.claims.length,release?0:2);
    assert.equal(p.minimumAgreements?.['golden-circle']?.guests,release?undefined:3);
    assert.deepEqual(qa.prepare('SELECT id,ref,show_id,total,paid,balance FROM bookings WHERE id=?').get(order.id),order);
  }
  console.log('Explicit named minimum approval, exact claim readback, release and unchanged ledger passed.');
}

export async function namedParity(owner,qa,floorOnly=false){
  isolated(qa);
  const {db}=await import('../lib/db.ts');
  const {bookingOperationalStaffIds}=await import('../../src/lib/bookingOperationalAuthority.ts');
  const {TOTP}=await import('otpauth');
  const {execFileSync}=await import('node:child_process');
  const {readFileSync}=await import('node:fs');
  const baseURL='http://localhost:4270',id='qa-'+randomUUID().slice(0,8);
  const context=await owner.context().browser().newContext({baseURL,viewport:{width:1280,height:900}});
  const page=await context.newPage();
  const errors=[];
  await context.route('**/*',route=>{
    if(new URL(route.request().url()).origin===baseURL)return route.continue();
    errors.push('outbound');return route.abort();
  });
  page.on('pageerror',e=>errors.push(e.name));
  page.setDefaultTimeout(8000);
  const auth=command=>execFileSync(process.execPath,['--import','tsx','scripts/auth.mjs',command,id],{stdio:'pipe'});
  const post=(client,path,data)=>api(client.context(),path,{method:'POST',headers:{origin:baseURL},data});
  const endpoint='/api/bookings/payment';
  let created=false;
  try{
    assert.equal((await api(context,'/api/floor?show=196')).status(),401);
    auth('create-reviewer');created=true;
    const credential=JSON.parse(readFileSync('.state/qa-auth-'+id+'.json'));
    const first=await post(page,'/api/auth',{action:'start',...credential});
    const otp=new TOTP({secret:(await first.json()).secret}),password=randomUUID();
    assert.equal((await post(page,'/api/auth',{action:'verify',password,code:otp.generate()})).status(),200);
    assert.equal((await post(page,endpoint,{})).status(),403);
    const {version}=qa.prepare('SELECT version FROM auth_accounts WHERE id=?').get(id);
    const grant=await post(owner,'/api/settings',{action:'staff',target:id,version,revision:0,role:floorOnly?'venue-manager':'box-office-staff',venues:['cape-town']});
    assert.equal(grant.status(),200);
    assert.equal((await post(page,endpoint,{})).status(),401);
    const challenge=await post(page,'/api/auth',{action:'start',login:id,password});
    assert.equal((await challenge.json()).step,'challenge');
    assert.equal((await post(page,'/api/auth',{action:'verify',password:'',code:otp.generate({timestamp:Date.now()+30000})})).status(),200);
    await view(page,'/terms');
    await page.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Accept & Continue'}).click();
    await page.waitForURL(url=>url.pathname==='/bookings'||floorOnly&&url.pathname==='/');
    if(!floorOnly)assert.equal((await post(page,endpoint,{})).status(),403);
    const store=db();
    isolated(store);
    const profile=bookingOperationalStaffIds.find(key=>!store.prepare('SELECT 1 FROM staff_profile_bindings WHERE profile=?').get(key));
    assert.ok(profile,'Use an unused fictional profile in the isolated fixture');
    store.prepare('INSERT INTO staff_profile_bindings VALUES(?,?,?,?,1)').run(id,profile,version,1);
    if(floorOnly){
      await minimumParity(page,qa);
      assert.deepEqual(errors,[]);
      return;
    }
    if(process.argv.includes('attendance-parity')){
      const source=qa.prepare(`SELECT ref,total,paid,balance FROM bookings WHERE source='corporate-direct'
        AND imported=0 AND guests=5 AND total=550001 AND json_array_length(entitlements)=2 ORDER BY id DESC LIMIT 1`).get();
      assert.ok(source);
      await view(page,'/corporate?ref='+source.ref);
      await page.getByRole('button',{name:'Allocate zones',exact:true}).click();
      await page.getByLabel('Middle Ring',{exact:true}).fill('2');
      const resize=page.getByRole('button',{name:'Save attendance',exact:true});
      for(const [width,height] of [[1280,900],[820,1050],[390,844]]){
        await page.setViewportSize({width,height});
        await resize.scrollIntoViewIfNeeded();
        await page.getByText(/Agreed total unchanged/).waitFor();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.screenshot({animations:'disabled',path:'../local-evidence/qa-attendance-'+width+'.png'});
      }
      const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/corporate')&&r.request().method()==='POST'),resize.click()]);
      assert.equal(saved.status(),200);
      const result=qa.prepare('SELECT ref,total,paid,balance FROM bookings WHERE ref=? AND guests=4').get(source.ref);
      assert.deepEqual(result,source);
      await page.setViewportSize({width:1280,height:900});
      console.log('Named multi-zone attendance retained all amounts across desktop, tablet and phone.');
    }
    const prior=qa.prepare(`SELECT b.id,b.ref,b.paid FROM bookings b JOIN shows s ON s.id=b.show_id WHERE s.venue='cape-town'
      AND b.imported=0 AND b.source='online' AND b.status='confirmed' AND b.payment='deposit_paid' AND b.balance>5000
      AND NOT EXISTS(SELECT 1 FROM eft_evidence e JOIN receipts r ON r.id=e.receipt WHERE r.booking_id=b.id)
      ORDER BY b.id DESC LIMIT 1`).get();
    assert.ok(prior,'Use an isolated Cape Town Standard checkout');
    const path='/payments?ref='+prior.ref;
    await view(page,path);
    await page.getByRole('button',{name:'Change theme',exact:true}).click();
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
    assert.equal(await page.getByRole('checkbox',{name:/confirm this EFT/}).count(),0);
    const bank='QA-'+randomUUID();
    await page.getByLabel('Amount received (R)').fill('25.01');
    await page.getByLabel('Bank reference').fill(bank);
    const save=async name=>{
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(endpoint)&&r.request().method()==='POST'),
        page.getByRole('button',{name,exact:true}).click()]);
      assert.equal(response.status(),200);
      return response.request().postDataJSON();
    };
    await save('Record payment');
    const paid=()=>qa.prepare('SELECT paid FROM bookings WHERE id=?').get(prior.id).paid;
    assert.equal(paid(),prior.paid+2501);
    await view(page,path);
    assert.equal(await page.getByText(bank,{exact:false}).count(),0);
    await page.getByRole('button',{name:'Correct Payment Details'}).click();
    await page.getByLabel('Corrected EFT amount (R)').fill('0.01');
    await page.screenshot({animations:'disabled',path:'../local-evidence/qa-bound-receipt.png'});
    const correction=await save('Save correction');
    assert.equal(paid(),prior.paid+1);
    await view(page,path);
    await page.getByRole('heading',{name:'EFT corrections'}).waitFor({state:'hidden'});
    assert.equal((await post(page,endpoint,correction)).status(),200);
    store.prepare('UPDATE staff_profile_bindings SET active=0 WHERE actor=?').run(id);
    assert.equal((await post(page,endpoint,correction)).status(),403);
    assert.equal(paid(),prior.paid+1);
    assert.deepEqual(errors,[]);
    console.log('Fictional MFA enrolment, role revocation, scope, direct EFT, protected correction, redaction and revoked replay passed.');
  }finally{
    await context.close();
    if(created)auth('disable');
  }
}
