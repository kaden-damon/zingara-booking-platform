import assert from 'node:assert/strict';
import {guestCheck} from './guest.browser.mjs';
import {api,forward} from './qa-browser.mjs';

export async function balanceCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const {ref,balance,fee,total}=await guestCheck(page);
  const main=page.getByRole('main');
  const press=name=>main.getByRole('button',{name}).click();
  const action=async name=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/book/balance')&&r.request().method()==='POST');
    await press(name);const response=await pending;assert.equal(response.status(),200);
  };
  await page.goto('/payments?ref='+ref);
  await action(/^Create balance link/);
  await action('Revoke link');
  await action(/^Create balance link/);
  await action('Send to guest inbox');
  const inbox='/communications?mine=1&topic=balance-link&q='+ref;
  const delivered=await api(page.context(),'/api/communications',{method:'POST',headers:{origin:'http://localhost:4270'},data:{action:'dispatch'}});
  assert.equal(delivered.status(),200);
  await page.goto(inbox);
  await main.getByRole('link',{name:'Open',exact:true}).click();
  await main.getByRole('link',{name:'Payment link',exact:true}).click();
  await main.getByRole('heading',{name:'Booking balance'}).waitFor();
  const destination=page.url();
  let posted;
  await page.route('**/api/book/balance',async route=>{
    const [response,concurrent]=await Promise.all([forward(route),forward(route)]);
    assert.equal(concurrent.status(),200);
    posted=response.status();
    await route.abort('failed');
  },{times:1});
  await press(/^Pay R/);
  await main.getByRole('alert').waitFor();
  assert.equal(posted,200);
  await action(/^Pay R/);
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  assert.equal(await main.getByText('Pay outstanding balance').count(),0);
  await page.goto(destination);await main.getByText('Payment received.',{exact:true}).waitFor();
  const data=qa.prepare(`SELECT paid,total,balance,(SELECT sum(fee) FROM receipts WHERE booking_id=b.id) fee,
    (SELECT count(*) FROM tickets WHERE booking_id=b.id AND status='valid') tickets,
    (SELECT count(*) FROM balance_links WHERE booking=b.id AND status='used') used,
    (SELECT count(*) FROM balance_links WHERE booking=b.id AND status='revoked') revoked
    FROM bookings b WHERE b.ref=?`).get(ref);
  assert.deepEqual({...data},{paid:total,total,balance:0,fee:fee+1000,tickets:2,used:1,revoked:1});
  const evidence=qa.prepare(`SELECT gross,fee FROM balance_actions a JOIN balance_links l ON l.id=a.link
    JOIN bookings b ON b.id=l.booking WHERE b.ref=? AND a.action='pay'`).all(ref);
  assert.deepEqual(evidence.map(x=>({...x})),[{gross:balance+1000,fee:1000}]);
  console.log('Balance link creation, revocation, inbox, simultaneous submissions, interrupted response, one settlement and fee reconciliation passed');
}
