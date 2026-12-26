import assert from 'node:assert/strict';
import {guestCheck} from './guest.browser.mjs';
import {forward} from './qa-browser.mjs';

// Only an authenticated disposable QA copy. The guest journey creates its own
// future pair, including a personalised second ticket. No identity is logged.
export async function amendCheck(page,qa,refund=false){
  assert.equal(process.env.Z2_QA,'1');
  const {ref,total,paid,fee}=await guestCheck(page);
  const guest='/book?ref='+ref;
  const main=page.getByRole('main');
  const panel=page.getByRole('dialog',{name:'Booking details'});
  const state=()=>qa.prepare(`SELECT b.guests,b.total,b.paid,b.balance,
    (SELECT count(*) FROM tickets WHERE booking_id=b.id AND status='valid') valid,
    (SELECT count(*) FROM tickets WHERE booking_id=b.id AND status='cancelled') retired,
    (SELECT sum(fee) FROM receipts WHERE booking_id=b.id) fee,
    (SELECT count(*) FROM events WHERE target=b.ref AND action='booking.guests-amended') changes
    FROM bookings b WHERE b.ref=?`).get(ref);
  const result=(path,action)=>page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST'&&
    r.request().postDataJSON().action===action);
  async function edit(next){
    const response=await page.goto('/bookings?selected='+ref);
    assert.equal(response.headers()['x-z2-qa'],'1');
    const lease=result('/api/bookings/locks','acquire');
    await panel.getByRole('button',{name:'Edit guest count',exact:true}).click();
    assert.equal((await lease).status(),200);
    const quoted=result('/api/bookings/amend','preview');
    await panel.getByRole('spinbutton',{name:'Guests',exact:true}).fill(String(next));
    const preview=await quoted;
    assert.equal(preview.status(),200);
    const body=await preview.json();
    assert.equal(body.guests,next);
    assert.equal(body.unit,total/2);
    const choose=panel.getByRole('combobox',{name:'Released payment'});
    if(next===2&&refund){
      assert.equal(await choose.inputValue(),'review-refund');
      assert.equal(body.refundReview,55000);
      assert.equal(body.barCredit,0);
      await panel.getByText(/^Refund review ·/).waitFor();
    }else if(next===2){
      const selected=result('/api/bookings/amend','preview');
      await choose.selectOption('bar-credit');
      const allocation=await selected;
      assert.equal(allocation.status(),200);
      assert.equal((await allocation.json()).barCredit,55000);
      await panel.getByText(/^Bar credit ·/).waitFor();
    }else{
      assert.equal(body.depositDue,55000);
      await panel.getByText(/^Deposit due before admission/).waitFor();
    }
    const saved=result('/api/bookings/amend','save');
    const release=result('/api/bookings/locks','release');
    await panel.getByLabel('Reason for change').fill('Fictional guest request');
    await panel.getByRole('button',{name:'Save guest count',exact:true}).click();
    assert.equal((await saved).status(),200);
    assert.equal((await release).status(),200);
    await page.reload();
    const guests=panel.locator('dt').filter({hasText:/^Guests$/});
    assert.equal(await guests.locator('+ dd').innerText(),String(next));
  }
  if(!refund){
    const before=state();
    await page.goto('/bookings?selected='+ref);
    const read=result('/api/bookings/extras','read');
    await panel.getByRole('button',{name:'Edit add-ons'}).click();
    assert.equal((await read).status(),200);
    await panel.getByRole('spinbutton',{name:'Vegan',exact:true}).fill('1');
    const save=result('/api/bookings/extras','save');
    await panel.getByRole('button',{name:'Save add-ons'}).click();
    assert.equal((await save).status(),200);
    await panel.getByText('1 × Vegan',{exact:true}).waitFor();
    await page.reload();
    await panel.getByText('Add-ons updated',{exact:true}).waitFor();
    assert.deepEqual(state(),before);
    console.log('Add-on saved, reloaded and reconciled with original financials and tickets');
  }
  await edit(3);
  const revised=total+total/2;
  assert.deepEqual({...state()},{guests:3,total:revised,paid,balance:revised-paid,valid:3,retired:0,fee,changes:1});
  await page.goto(guest);
  await main.locator('dt').filter({hasText:/^Deposit due$/}).waitFor();
  await main.getByText(/Ticket 3 of 3/).click();
  await main.getByRole('textbox',{name:'Guest name'}).waitFor();
  assert.equal(await main.getByRole('img',{name:'Admission QR for ticket 3'}).count(),0);
  assert.equal(await main.getByRole('button',{name:'Download All Tickets'}).count(),0);
  await page.goto('/payments?ref='+ref);
  const creating=result('/api/book/balance',refund?'create-guest-deposit':'create-deposit');
  if(refund){
    const button=main.getByRole('button',{name:'Create Deposit Link',exact:true});
    await main.getByLabel('Guests requiring deposit').fill('4');
    assert.equal(await button.isDisabled(),true);
    await main.getByLabel('Guests requiring deposit').fill('1');
    await button.click();
  }else await main.getByRole('button',{name:/^Create deposit link ·/}).click();
  assert.equal((await creating).status(),200);
  await main.getByLabel('Guest sign-in required').waitFor();
  await page.goto(guest);
  await main.locator('a[href^="/book/balance?link="]').click();
  await main.getByText('Deposit due',{exact:true}).waitFor();
  for(const text of ['Payment and gratuity:',
    'A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night',
    'Should you wish to settle your booking in full upfront, please contact our Box Office directly.',
    'Box Office: boxoffice@zingara.co.za · 021 891 0448',
    'No children under 13 will be admitted. Guests aged 13–18 require parental guidance.'])
    await main.getByText(text,{exact:true}).waitFor();
  await main.getByText('Your evening',{exact:true}).click();
  await main.getByText('Canapés served: 17:30 to 18:30',{exact:true}).waitFor();
  await main.getByText('Cancellation & guest reductions',{exact:true}).click();
  await main.getByRole('link',{name:'Read the cancellation policy'}).waitFor();
  let replies;
  await page.route('**/api/book/balance',async route=>{
    const responses=await Promise.all([forward(route),forward(route)]);
    replies=responses.map(r=>r.status());
    await route.fulfill({response:responses[0]});
  },{times:1});
  await main.getByRole('button',{name:/^Pay R/}).click();
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await main.getByText('Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.',{exact:true}).waitFor();
  assert.deepEqual(replies,[200,200]);
  await main.getByText(/Ticket 3 of 3/).click();
  await main.getByRole('img',{name:'Admission QR for ticket 3'}).waitFor();
  assert.deepEqual({...state()},{guests:3,total:revised,paid:paid+55000,balance:revised-paid-55000,valid:3,retired:0,fee:fee+1000,changes:1});
  await edit(2);
  assert.deepEqual({...state()},{guests:2,total:total+55000,paid:paid+55000,balance:total-paid,valid:2,retired:1,fee:fee+1000,changes:2});
  await page.goto(guest);
  const allocation=main.locator('dt').filter({hasText:refund?/^Refund Review$/:/^Bar allocation$/});
  assert.match((await allocation.locator('+ dd').innerText()).replace(/\s+/g,''),/^R550[,.]00$/);
  await main.getByText('Ticket 2 of 2 · Alex Guest').click();
  await main.getByRole('img',{name:'Admission QR for ticket 2'}).waitFor();
  assert.equal(await main.getByText(/Ticket 3 of/).count(),0);
  return {ref,increased:true,deposit:true,duplicatePaymentProtected:true,reduced:true,retained:true};
}
