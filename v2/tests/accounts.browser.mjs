import assert from 'node:assert/strict';
import {forward} from './qa-browser.mjs';
import {amendCheck} from './amend.browser.mjs';

export async function accountsCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const main=page.getByRole('main'),field=name=>main.getByLabel(name,{exact:true});
  const click=name=>main.getByRole('button',{name,exact:true}).click();
  const first=await page.goto('/payments/accounts?new=1&venue=cape-town');
  assert.equal(first.headers()['x-z2-qa'],'1');
  await field('Customer or company').fill('Fictional Stage');
  await field('Billing email').fill('test@example.invalid');
  await field('Billing address').fill('12 Fictional Street');
  await field('Guests').fill('18');
  await main.getByRole('combobox',{name:'VAT treatment',exact:true}).selectOption('inclusive');
  await field('Description 1').fill('Fictional theatre package');
  await field('Quantity 1').fill('2');
  await field('Unit price 1').fill('1150');
  await field('VAT % 1').fill('15');
  let result;
  await page.route('**/api/payments/accounts',async route=>{
    const responses=await Promise.all([forward(route),forward(route)]);
    result=await Promise.all(responses.map(async r=>{
      assert.equal(r.status(),200);
      return r.json();
    }));
    await route.fulfill({response:responses[0]});
  },{times:1});
  await click('Save draft');
  await main.getByText('Local draft · Version 1').waitFor();
  assert.deepEqual(result.map(r=>r.replay).sort(),[false,true]);
  const ref=result[0].ref;
  const data=()=>qa.prepare(`SELECT version,json_extract(snapshot,'$.totalCents') total,json_extract(snapshot,'$.taxCents') tax
    FROM invoice_drafts WHERE document=? ORDER BY version`).all(Number(ref.slice(3))).map(r=>[r.version,r.total,r.tax]);
  assert.deepEqual(data(),[[1,230000,30000]]);
  await main.getByText('Revise draft').click();
  await field('Quantity 1').fill('3');
  await click('Save draft');
  await main.getByText('Local draft · Version 2').waitFor();
  await page.reload();
  await main.getByRole('link',{name:'Previous version'}).click();
  await main.getByText('Local draft · Version 1').waitFor();
  assert.deepEqual(data(),[[1,230000,30000],[2,345000,45000]]);
  const booking=qa.prepare("SELECT ref FROM bookings WHERE source='online' AND imported=0 AND status IN ('confirmed','checked_in') AND total>0 AND json_extract(details,'$.valueAllocation') IS NULL ORDER BY id LIMIT 1").get();
  assert.ok(booking);
  await page.goto('/payments/accounts?booking='+booking.ref);
  await main.getByText('Booking invoices require a verified, approved Accounts profile.').waitFor();
  assert.equal(await main.getByRole('button',{name:'Save draft'}).count(),0);
  const evidence=()=>qa.prepare('SELECT paid,balance,total,gratuity FROM bookings WHERE ref=?').get(booking.ref);
  const prior=evidence();
  await page.goto('/payments?ref='+booking.ref);
  for(const accepted of [true,false]){
    await main.locator('summary').filter({hasText:'Show gratuity'}).click();
    const box=main.getByRole('checkbox',{name:'Guest has agreed to the recorded gratuity'});
    assert.equal(await box.isChecked(),!accepted);
    await box.setChecked(accepted);
    const pending=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/bookings/payment'));
    await click('Save agreement');
    assert.equal((await pending).status(),200);
    await main.getByRole('button',{name:'Save agreement'}).waitFor({state:'hidden'});
    await page.reload();
    assert.deepEqual(evidence(),prior);
    assert.equal(qa.prepare("SELECT json_extract(details,'$.gratuityAcceptance.accepted') value FROM bookings WHERE ref=?").get(booking.ref).value,Number(accepted));
  }
  console.log('Optional gratuity agreement, withdrawal, unchanged money and reload passed');
  console.log('Accounts draft, concurrent retry, immutable prior version, saved VAT and restricted booking invoice passed');
}
export async function reductionCheck(page,qa){
  const {ref}=await amendCheck(page,qa,true);
  const main=page.getByRole('main');
  await page.goto('/payments/reviews');
  await main.getByRole('link',{name:new RegExp(ref)}).click();
  await main.getByRole('button',{name:'Check refund evidence'}).click();
  await main.getByText('PayFast refunds are not enabled for this environment.').waitFor();
  const before=qa.prepare('SELECT paid,balance,total FROM bookings WHERE ref=?').get(ref);
  await main.getByLabel('Accounts review note').fill('Fictional guest reduction checked.');
  await main.getByRole('button',{name:'Save review'}).click();
  await main.getByText(/Fictional guest reduction checked\..*UTC/).waitFor();
  assert.equal(qa.prepare('SELECT count(*) n FROM reduction_reviews r JOIN bookings b ON b.id=r.booking_id WHERE b.ref=?').get(ref).n,1);
  assert.deepEqual(qa.prepare('SELECT paid,balance,total FROM bookings WHERE ref=?').get(ref),before);
  console.log('Refund Review on a guest reduction, saved evidence and unchanged balance passed');
}
