import assert from 'node:assert/strict';
import {cameraLaunch} from './pwa-camera.mjs';
import {api} from './qa-browser.mjs';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import {TOTP} from 'otpauth';
import {enquiryCheck} from './enquiries.browser.mjs';
import {guestCheck} from './guest.browser.mjs';
import {floorCheck} from './floor.browser.mjs';
import {DatabaseSync} from 'node:sqlite';
import {gzipSync} from 'node:zlib';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
assert.equal(process.env.Z2_QA,'1');
const base='http://localhost:4270';
const folder='../local-evidence/';
const out=folder+'qa-';
const qa=new DatabaseSync('.state/qa.sqlite',{readOnly:true});
const {options,dispose}=await cameraLaunch();
const browser=await chromium.launch(options);
const context=await browser.newContext({baseURL:base,viewport:{width:1392,height:950},timezoneId:'Africa/Johannesburg'});
context.setDefaultTimeout(7500);
const page=await context.newPage();
const violations=[];
await context.route('**/*',route=>{
  if(new URL(route.request().url()).origin!==base){violations.push('outbound request');return route.abort()}
  return route.continue();
});
page.on('pageerror',e=>violations.push(e.name));
page.on('console',m=>{if(m.type()==='error'&&/content security policy/i.test(m.text()))violations.push('CSP')});
async function screen(name){
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.images].map(image=>image.decode().catch(()=>{})));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const width=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
  if(width>1)violations.push(name+' overflow '+width);
  if(process.env.Z2_CAPTURE==='1')await page.screenshot({path:out+name+'.png'});
}
const submit=async(skipBody=false)=>{const result=page.waitForResponse(r=>r.url()===base+'/api/auth'&&r.request().method()==='POST');await page.locator('button[type=submit]').click();const res=await result;assert.equal(res.status(),200);return skipBody?null:res.json()};
try{
  const gate=await api(context,'/api/floor?show=196');
  assert.equal(gate.status(),401);
  assert.equal(gate.headers()['x-z2-qa'],'1','Require QA server before any browser writes');
  assert.equal((await api(context,'/api/profile',{method:'POST',data:{action:'theme',theme:'light'}})).status(),403);
  await page.goto('/bookings?q=private');
  await page.waitForURL(base+'/login?next=%2Fbookings');
  await screen('login');
  const fresh=!fs.existsSync('.state/qa-login.json');
  const access=JSON.parse(fs.readFileSync(fresh?'.state/qa-auth-owner.json':'.state/qa-login.json'));
  await page.locator('[name=login]').fill(access.login);
  await page.locator('[name=password]').fill(access.password);
  const challenge=await submit();
  if(fresh){
    assert.equal(challenge.step,'enrol');
    access.secret=challenge.secret;
    access.password=randomBytes(21).toString('base64url');
    await page.locator('[name=confirm]').fill(access.password);
    await page.locator('[name=password]').fill(access.password);
  }else assert.equal(challenge.step,'challenge');
  const otp=new TOTP({secret:access.secret});
  await page.locator('[name=code]').fill(otp.generate());
  const signed=await submit(!fresh);
  if(fresh){
    assert.equal(signed.step,'signed-in');
    assert.ok(signed.recoveryCodes.length);
    fs.writeFileSync('.state/qa-login.json',JSON.stringify(access),{flag:'wx',mode:0o600});
    await page.getByRole('checkbox').check();
    await page.locator('button[type=submit]').click();
  }
  if(fresh){
    await page.waitForURL(base+'/terms');
    assert.equal((await api(page.context(),'/api/settings',{method:'POST',headers:{origin:base},data:{action:'staff'}})).status(),401);
    assert.equal(await page.getByRole('navigation').count(),0);
    await page.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Accept & Continue'}).click();
  }
  await page.waitForURL(base+(fresh?'/':'/bookings'));
  console.log('Auth, origin, MFA and redirects passed');
  const prior=qa.prepare("SELECT ref FROM bookings WHERE imported=0 AND source='online' AND archived=0 AND status='confirmed' ORDER BY id LIMIT 1").get();
  if(prior){
    await page.goto('/book?ref='+prior.ref);
    await page.getByRole('heading',{name:'Booking confirmed'}).waitFor();
    console.log('Confirmed existing order after server restart');
  }
  const metrics={};
  const views={home:'/',book:'/book',bookings:'/bookings',enquiries:'/enquiries',floor:'/floor?show=196',operations:'/operations',reports:'/reports',communications:'/communications',settings:'/settings',arrivals:'/arrivals',security:'/security'};
  const targeted=process.env.Z2_QA_TARGETED==='1'&&process.argv.length>2;
  for(const [name,url] of Object.entries(targeted?{}:views)){
    const res=await page.goto(url);
    assert.equal(res.status(),200);
    await page.locator('main h1').first().waitFor({state:'visible'});
    assert.equal(await page.getByText('We couldn’t open this page.').count(),0);
    await screen(name);
    const info=await page.evaluate(()=>{
      const [n]=performance.getEntriesByType('navigation');
      return {DCL:Math.round(n.domContentLoadedEventEnd),load:Math.round(n.loadEventEnd),requests:performance.getEntriesByType('resource').length,scripts:Array.from(document.scripts,s=>s.src).filter(Boolean)};
    });
    const sizes=info.scripts.filter(s=>s.startsWith(base+'/_next/static/')).map(url=>fs.readFileSync('.next/'+new URL(url).pathname.slice('/_next/'.length)));
    delete info.scripts;
    const zipped=sizes.map(b=>gzipSync(b).length);
    metrics[name]={...info,raw:sizes.reduce((a,b)=>a+b.length,0),gzip:zipped.reduce((a,b)=>a+b,0),largest:Math.max(...zipped)};
  }
  for(const view of Object.values(metrics)){
    assert.ok(view.DCL<=500 && view.load<=1000 && view.requests<=32,'Local navigation exceeded its time or request budget');
    assert.ok(view.raw<=1320000 && view.gzip<=320000 && view.largest<=170000);
  }
  if(!targeted){fs.writeFileSync(out+'metrics.json',JSON.stringify(metrics,null,2));console.log(metrics)}
  for(const task of (process.argv.slice(2).length?process.argv.slice(2):['guest','floor-detail','scanner','documents','legal','register','edit','recovery','enquiries','quotes','transfer','admission','manifest','office','issuance','failures','floor','floor-operations','cases','verification','theme','imported','management','balance','reconciliation','reviews','calendar','floor-inventory','comp','automatic','customers','financial','audit','privacy','experience','issues','training','routing','notices','promotions','maintenance','ticket-sales','forecast','operations','accounts','amend','corporate','reduction','reinstate','staff-sale','analytics','daily'])){
    if(task==='tent')await (await import('./tent.browser.mjs')).tentCheck(page);
    if(task==='guest'||task==='tent-checkout'||task==='seat'){
      const receipt=task!=='seat'?await guestCheck(page,task==='tent-checkout'):
        qa.prepare("SELECT ref,show_id AS show FROM bookings WHERE imported=0 AND NOT EXISTS (SELECT 1 FROM tables WHERE booking_id=bookings.id) ORDER BY id DESC LIMIT 1").get();
      const booked=qa.prepare('select id,ref,guests,total,paid,balance from bookings where ref=?').get(receipt.ref);
      assert.deepEqual([booked.guests,booked.total,booked.paid,booked.balance],[2,308000,110000,198000]);
      assert.equal(qa.prepare('select count(*) n from receipts where booking_id=? and amount=110000 and fee=1000').get(booked.id).n,1);
      assert.equal(qa.prepare("select count(*) n from tickets where booking_id=? and status='valid'").get(booked.id).n,2);
      await page.goto('/bookings?venue=cape-town&show='+receipt.show+'&payment=deposit_paid&q='+booked.ref);
      await page.getByText(booked.ref,{exact:true}).click();
      await page.getByRole('dialog').getByText('Pat Guest').waitFor();
      await screen('detail');
      const floor=await api(context,'/api/floor?show='+receipt.show);
      assert.equal(floor.status(),200);
      assert.ok((await floor.text()).includes(booked.ref));
      await page.getByRole('dialog').getByRole('link',{name:'Floor Studio'}).click();
      await page.locator('aside').getByText(booked.ref,{exact:true}).waitFor();
      await page.getByRole('button',{name:/^Assign to/}).first().click();
      const committing=page.waitForResponse(r=>r.url().endsWith('/api/floor') && r.request().method()==='POST');
      await page.getByRole('button',{name:'Save',exact:true}).click();
      assert.equal((await committing).status(),200);
      const assignment=qa.prepare('SELECT code FROM tables WHERE booking_id=?').all(booked.id);
      assert.equal(assignment.length,1);
      await page.reload();
      await page.locator('aside').getByRole('link',{name:/Pat Guest/}).first().click();
      await page.getByRole('dialog').getByText(String(assignment[0].code),{exact:true}).waitFor();
      await page.getByRole('tab',{name:'Activity',exact:true}).click();
      const timeline=page.getByRole('region',{name:'Booking activity'});
      await timeline.getByText('Table '+assignment[0].code+' assigned',{exact:true}).waitFor();
      await timeline.getByText('Ticket name updated',{exact:true}).waitFor();
      await timeline.getByText('Booking confirmed',{exact:true}).waitFor();
      assert.deepEqual(qa.prepare('SELECT total,paid,balance FROM bookings WHERE id=?').all(booked.id).map(b=>[b.total,b.paid,b.balance]),[[308000,110000,198000]]);
      console.log('Guest → saved receipt, tickets, Admin combined search, single table assignment and Admin readback passed');
      await (await import('./floor.browser.mjs')).assignmentCheck(page,receipt.show,booked.ref);
      await (await import('./floor-seats.browser.mjs')).floorSeatsCheck(page,receipt.show,booked.ref);
      // A targeted run ends here with the activity drawer covering Sign out.
      if(await page.getByRole('dialog').isVisible())await page.goto('/book');
    }
    if(task==='restart'){
      const cancelled=qa.prepare(`SELECT b.ref FROM bookings b JOIN cancellation_reviews c ON c.booking_id=b.id
        WHERE b.imported=0 AND b.status='cancelled' AND b.source='online'
        AND NOT EXISTS(SELECT 1 FROM tickets WHERE booking_id=b.id AND status<>'cancelled') LIMIT 1`).get();
      assert.ok(cancelled);
      await page.goto('/book?ref='+cancelled.ref);
      await page.getByRole('heading',{name:'Booking cancelled'}).waitFor();
      assert.equal(await page.getByAltText(/Admission QR/).count(),0);
      await (await import('./cases.browser.mjs')).caseRestart(page,qa);
      if(qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='quote_actions'").get())await (await import('./quotes.browser.mjs')).quoteRestart(page,qa);
      await (await import('./imported.browser.mjs')).importedRestart(page,qa);
      if(qa.prepare("SELECT 1 FROM events WHERE action='booking.created' AND json_type(data,'$.creatorVersion')='integer'").get())
        await (await import('./staff-sale.browser.mjs')).staffSaleRestart(page,qa);
      if(qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='issue_media'").get()){
        const saved=qa.prepare("SELECT issue,id,digest FROM issue_media WHERE filename='clip.mp4' ORDER BY rowid DESC LIMIT 1").get();
        if(saved){
          const file=await api(context,'/api/admin/issues?id='+saved.issue+'&attachment='+saved.id);
          assert.equal(file.status(),200);
          const {createHash}=await import('node:crypto');
          assert.equal(createHash('sha256').update(await file.body()).digest('hex'),saved.digest);
          console.log('Restart retained authorised original movie bytes, matched digest.');
        }
      }
    }
    if(task==='scanner')await (await import('./scanner.browser.mjs')).scannerCheck(page,qa);
    if(task==='floor-detail')console.log('Floor details',await (await import('./floor-details.browser.mjs')).floorDetailCheck(page,qa));
    if(task==='floor-operations')await (await import('./floor-operations.browser.mjs')).floorOperationsCheck(page);
    if(task==='management')await (await import('./management.browser.mjs')).managementCheck(page,qa);
    if(task==='reviews')await (await import('./communications.browser.mjs')).reviewsCheck(page);
    if(task==='record-quote'){
      await enquiryCheck(page,qa);
      console.log('Recorded acceptance passed',await (await import('./quotes.browser.mjs')).quoteCheck(page,qa,true));
    }
    if(task==='quotes')console.log('Quotations',await (await import('./quotes.browser.mjs')).quoteCheck(page,qa));
    if(task==='operations')console.log('Platform operations',await (await import('./operations.browser.mjs')).operationsCheck(page));
    if(task==='opening')await (await import('./opening.browser.mjs')).openingCheck(page);
    if(task==='forecast')console.log('Management Forecast',await (await import('./forecast.browser.mjs')).forecastCheck(page));
    if(task==='ticket-sales')console.log('Ticket Sales',await (await import('./ticket-sales.browser.mjs')).ticketSalesCheck(page));
    if(task==='promotions')console.log('Promotions',await (await import('./promotions.browser.mjs')).promotionsCheck(page));
    if(task==='maintenance')console.log('Maintenance',await (await import('./maintenance.browser.mjs')).maintenanceCheck(page));
    if(task==='notices'){await (await import('./communications-operational.browser.mjs')).operationalNoticesCheck(page);console.log('Operational notices passed')}
    if(task==='routing')await (await import('./staff-notices.browser.mjs')).routingCheck(page);
    if(task==='calendar-parity')await (await import('./calendar.browser.mjs')).calendarParity(page,qa,screen);
    if(task==='floor-parity')await (await import('./staff-sale.browser.mjs')).staffFloorMoves(page,qa);
    if(task==='direct-parity')await (await import('./parity.browser.mjs')).directParity(page,qa,screen);
    if(task==='minimum-parity')await (await import('./parity.browser.mjs')).namedParity(page,qa,true);
    if(task==='named-parity')await (await import('./parity.browser.mjs')).namedParity(page,qa);
    if(task==='review-parity')await (await import('./parity.browser.mjs')).reviewParity(page,qa,screen);
    if(task==='booking-feedback')await (await import('./communications-feedback.browser.mjs')).feedbackCheck(page,qa,screen);
    if(task==='copies')await (await import('./staff-notices.browser.mjs')).dailyCopiesCheck(page,qa);
    if(task==='training')console.log('Academy',await (await import('./training.browser.mjs')).trainingCheck(page));
    if(task==='issue-size')await (await import('./issue-size.browser.mjs')).issueSizeCheck(page,qa);
    if(task==='issues')await (await import('./issues.browser.mjs')).issuesCheck(page,qa);
    if(task==='experience')await (await import('./experience.browser.mjs')).phraseCheck(page,qa);
    if(task==='privacy')await (await import('./privacy.browser.mjs')).privacyCheck(page);
    if(task==='audit')await (await import('./audit.browser.mjs')).auditCheck(page);
    if(task==='financial')await (await import('./calendar-financial.browser.mjs')).financialCheck(page);
    if(task==='automatic')console.log('Automatic placement',await (await import('./floor-automatic.browser.mjs')).floorAutomaticCheck(page));
    if(task==='reconciliation')console.log('Reconciliation',await (await import('./reconciliation.browser.mjs')).reconciliationCheck(page));
    if(task==='comp')console.log('Complimentary',await (await import('./comp.browser.mjs')).compCheck(page,qa));
    if(task==='customers')await (await import('./customer.browser.mjs')).customersCheck(page,qa);
    if(task==='accounts')await (await import('./accounts.browser.mjs')).accountsCheck(page,qa);
    if(task==='daily')await (await import('./daily-analytics.browser.mjs')).dailyCheck(page,qa);
    if(task==='analytics')await (await import('./management-analytics.browser.mjs')).managementAnalyticsCheck(page,qa);
    if(task==='staff-sale'){
      await (await import('./staff-sale.browser.mjs')).staffSaleCheck(page,qa);
      await (await import('./staff-sale-customer.browser.mjs')).staffSaleCustomerCheck(page,qa);
    }
    if(task==='reinstate')await (await import('./management.browser.mjs')).reinstatementCheck(page,qa);
    if(task==='reduction')await (await import('./accounts.browser.mjs')).reductionCheck(page,qa);
    if(task==='amend'){await (await import('./amend.browser.mjs')).amendCheck(page,qa);console.log('Amendment and deposit checkout passed')}
    if(task==='corporate')await (await import('./corporate-office.browser.mjs')).corporateOfficeCheck(page,qa);
    if(task==='balance')await (await import('./balance.browser.mjs')).balanceCheck(page,qa);
    if(task==='floor-inventory')await (await import('./floor-inventory.browser.mjs')).floorInventoryCheck(page);
    if(task==='pickers')await (await import('./pickers.browser.mjs')).pickerCheck(page);
    if(task==='calendar')console.log('Calendar',await (await import('./calendar.browser.mjs')).calendarCheck(page));
    if(task==='cases')await (await import('./cases.browser.mjs')).caseCheck(page,qa);
    if(task==='verification'){
      await (await import('./verification.browser.mjs')).verificationCheck(page,qa);
      console.log('Private code challenge, scoped access, two venues, ticket state and clearing passed');
    }
    if(task==='imported')await (await import('./imported.browser.mjs')).importedCheck(page,qa);
    if(task==='documents'){
      await (await import('./guest.browser.mjs')).ticketDocumentsCheck(page,qa.prepare("SELECT ref FROM bookings WHERE imported=0 AND status='confirmed' ORDER BY id DESC LIMIT 1").get().ref);
      console.log('PDF and ZIP guest downloads passed');
    }
    if(task==='edit'){
      await (await import('./register.browser.mjs')).registerEditCheck(page,qa);
      console.log('Two-tab register edit, safe retry, history, imported notes and filtered report passed');
    }
    if(task==='followup')await (await import('./office.browser.mjs')).followupCheck(page,qa,qa.prepare("SELECT d.ref FROM message_deliveries d JOIN bookings b ON b.ref=d.ref JOIN guest_orders o ON o.booking_id=b.id WHERE d.topic='payment-received' AND b.status='checked_in' AND b.payment='fully_paid' AND b.imported=0 AND o.actor='owner' ORDER BY d.outbox_id DESC LIMIT 1").get().ref);
    if(task==='office')await (await import('./office.browser.mjs')).officeCheck(page,qa);
    if(task==='restart'){
      const saved=qa.prepare("SELECT ref,show_id FROM bookings WHERE imported=0 AND source='online' AND status='checked_in' AND balance=0 ORDER BY id DESC LIMIT 1").get();
      assert.ok(saved);
      await page.goto('/arrivals?show='+saved.show_id,{waitUntil:'networkidle'});
      await page.getByLabel('Ticket code or booking reference').fill(saved.ref);
      await page.getByRole('button',{name:'Check ticket',exact:true}).click();
      const details=page.getByRole('region',{name:'Ticket details'});
      await details.getByText('Paid in full',{exact:true}).waitFor();
      await details.getByText('2 of 2 checked in',{exact:true}).waitFor();
      await details.getByText(/Duplicate admission blocked/).waitFor();
      assert.equal(await details.getByText(/^Balance Due/).count(),0);
      await page.goto('/payments?ref='+saved.ref);
      await page.getByRole('main').getByText('Paid in full',{exact:true}).waitFor();
      assert.equal(await page.getByRole('heading',{name:'Record an EFT'}).count(),0);
      const open=qa.prepare("SELECT ref FROM bookings WHERE imported=0 AND status='confirmed' ORDER BY id DESC LIMIT 1").get();
      await page.goto('/book?ref='+open.ref);
      await page.locator('summary').filter({hasText:'Ticket 1 of 2'}).click();
      const qr=page.getByAltText('Admission QR for ticket 1');
      await qr.waitFor();
      assert.ok(await qr.evaluate(async img=>{await img.decode();return img.naturalWidth>=192}));
      console.log('Restart passed. Original ticket available, duplicate entry denied, settlement preserved and no stale balance badge.');
    }
    if(task==='legal'){
      await (await import('./legal.browser.mjs')).legalCheck(page);
      console.log('Legal Centre and all nine policies passed');
    }
    if(task==='manifest'){
      await (await import('./manifest.browser.mjs')).manifestCheck(page,qa);
      console.log('Daily manifest, arrival counts, balance and print passed');
    }
    if(task==='admission')await (await import('./admission.browser.mjs')).admissionCheck(page,qa);
    if(task==='transfer'){
      await (await import('./register.browser.mjs')).registerTransferCheck(page,qa);
      console.log('Show transfer, seating, guest and financial readback passed');
    }
    if(task==='register'){
      await (await import('./register.browser.mjs')).registerCheck(page,qa);
      console.log('Corporate secondary seating, combined filters, excluded Standard and exact archived search passed');
    }
    if(task==='failures')console.log('Booking failures',await (await import('./failure-report.browser.mjs')).failuresCheck(page,qa));
    if(task==='issuance'){
      await (await import('./guest.browser.mjs')).issuanceRecoveryCheck(page,qa);
      console.log('Interrupted ticket issuance, reload and single settlement passed');
    }
    if(task==='recovery'){
      await (await import('./guest.browser.mjs')).guestRecoveryCheck(page,qa);
      console.log('Interrupted booking recovery passed');
    }
    if(task==='enquiries'){
      await enquiryCheck(page,qa);
      console.log('Johannesburg Corporate and Cape Town Waitlist readback passed');
    }
    if(task==='floor') console.log('Floor',await floorCheck(page));
    if(task==='workspace')await (await import('./workspace.browser.mjs')).workspaceCheck(page,qa);
    if(task==='navigation')await (await import('./navigation.browser.mjs')).navigationCheck(page);
    if(task==='theme'){
      await page.goto('/');
      const change=async()=>{const res=page.waitForResponse(r=>r.url().endsWith('/api/profile'));await page.getByRole('button',{name:'Change theme'}).click();assert.equal((await res).status(),200);await page.reload()};
      if(await page.locator('html').getAttribute('data-theme')==='dark')await change();
      assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
      await page.getByRole('button',{name:'Feedback',exact:true}).click();
      await page.locator('textarea').fill('Calendar and seating review');
      await page.getByRole('button',{name:'Submit feedback'}).click();
      await page.getByText('Feedback received').waitFor();
      await page.goto('/operations');await page.getByRole('button',{name:'Management feedback'}).click();await page.getByText('Calendar and seating review').first().waitFor();
      if(qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='verification_grants'").get()&&qa.prepare("SELECT granted FROM verification_grants WHERE actor='owner'").get()?.granted)Object.assign(views,{verify:'/verification',intake:'/report-a-scam',cases:'/scam-reports'});
      for(const [w,h] of [[390,844],[820,1000]]){
        await page.setViewportSize({width:w,height:h});
        for(const [name,url] of Object.entries(views)){
          await page.goto(url);await page.locator('main h1').first().waitFor({state:'visible'});
          assert.equal(await page.getByText('We couldn’t open this page.').count(),0);await screen(name+'-'+w);
        }
      }
      await change();
      assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
      console.log('Feedback, theme persistence and '+(Object.keys(views).length*2)+' responsive views passed');
    }
  }
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.waitForURL(base+'/login');
  assert.equal((await api(context,'/api/floor?show=196')).status(),401);
  assert.deepEqual(violations,[]);
  console.log('Revocation, no JS errors, no external requests, no horizontal overflow');
} catch(error) {
  if(process.env.Z2_CAPTURE==='1'&&!page.url().includes('/login'))await screen('failure');
  console.error('QA stopped at',new URL(page.url()).pathname,violations,error.message.slice(0,400),error.stack.split('\n').filter(l=>l.includes('.mjs:')).slice(-3));
  process.exitCode=1;
}finally{await context.close();await browser.close();await dispose();qa.close()}
