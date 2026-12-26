import assert from 'node:assert/strict';
import {api,forward} from './qa-browser.mjs';
import {floorContractCheck} from './floor-contract.browser.mjs';

// Only the authenticated QA copy, using fictional details and local settlement.
export async function staffSaleCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  assert.match(qa.prepare('PRAGMA database_list').get().file,/\/\.state\/qa\.sqlite$/);
  const now=new Date();
  const available=qa.prepare(`SELECT 1 FROM tables WHERE show_id=? AND status='available'
    AND physical=1 AND configured=1 AND zone='golden-circle' AND capacity>=3
    AND parent_id IS NULL AND booking_id IS NULL AND override=0 LIMIT 1`);
  let choice;
  for(let month=0;month<6&&!choice;month++){
    const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+month,1)).toISOString().slice(0,7);
    const response=await api(page.context(),'/api/calendar?month='+date);
    assert.equal(response.status(),200);
    const {performances}=await response.json();
    const eligible=performances.filter(p=>!p.buyout&&p.status==='active'&&p.date>now.toISOString().slice(0,10)&&
      !p.date.endsWith('-12-31')&&p.sections.some(s=>s.zone==='golden-circle'&&s.capacity-s.guests>=3));
    choice=eligible.find(p=>available.get(p.id))??eligible[0];
  }
  assert.ok(choice,'Choose a future QA performance with three Golden Circle seats.');
  const opened=await page.goto('/bookings/new?show='+choice.id);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const field=name=>main.getByLabel(name,{exact:true});
  const endpoint='/api/bookings/staff-sale';
  const result=action=>page.waitForResponse(r=>r.url().endsWith(endpoint)&&r.request().method()==='POST'&&
    r.request().postDataJSON().action===action);
  await main.getByRole('heading',{name:'New Standard booking'}).waitFor();
  await main.getByRole('combobox',{name:'Section',exact:true}).selectOption('golden-circle');
  await field('Paid').fill('2');
  await field('COMP').fill('1');
  await field('First name').fill('Fictional');
  await field('Last name').fill('Party');
  await field('Email (optional)').fill('staff-sale@example.invalid');
  await field('Mobile (optional)').fill('+27 82 123 4567');
  const agreement=main.locator('label').filter({has:page.getByRole('checkbox')});
  assert.equal(await agreement.locator('span > span').textContent(),'I have read and agree to the Terms & Conditions, Booking Terms and Booking & Cancellation Policy.');
  assert.deepEqual(await agreement.locator('a').evaluateAll(a=>a.map(l=>l.getAttribute('href'))),
    ['terms-and-conditions','booking-terms','booking-and-cancellation-policy','privacy-policy'].map(slug=>'/book?policy='+slug));
  await main.getByRole('checkbox').check();
  async function review(){
    const response=result('review');
    await button('Review booking').click();
    const checked=await response;
    assert.equal(checked.status(),200);
    const values=await checked.json();
    assert.deepEqual([values.guests,values.paidGuests,values.compGuests,values.fee],[3,2,1,1000]);
    assert.ok(values.payment>0&&values.total===values.payment+values.balance);
    await button('Pay now').waitFor();
    return values;
  }
  const first=await review();
  await main.getByRole('combobox',{name:'COMP category',exact:true}).selectOption('media');
  await button('Review booking').waitFor();
  assert.equal(await button('Pay now').count(),0);
  const totals=await review();
  assert.equal(totals.total,first.total);
  assert.ok(first.revision!==totals.revision);
  // Lose a committed response. The retry must recover the same receipt.
  let committed;
  const dropped=async route=>{
    const saved=await forward(route);
    assert.ok(saved.ok());
    committed=await saved.json();
    await route.abort('failed');
  };
  await page.route('**'+endpoint,dropped);
  try{
    await button('Pay now').click();
    await button('Retry payment').waitFor();
  }finally{await page.unroute('**'+endpoint,dropped)}
  assert.ok(committed?.ref&&!committed.replay);
  const response=result('pay');
  await button('Retry payment').click();
  const retry=await response;
  assert.ok(retry.ok());
  const {ref,replay}=await retry.json();
  assert.ok(ref===committed.ref&&replay);
  await page.waitForURL(url=>url.pathname==='/bookings'&&url.searchParams.get('selected')===ref);
  const panel=page.getByRole('dialog',{name:'Booking details'});
  await panel.getByRole('heading',{name:'Fictional Party'}).waitFor();
  await page.reload();
  await panel.getByText('Golden Circle: 2 Paid + 1 Media',{exact:true}).waitFor();
  const read=label=>panel.locator('dt').filter({hasText:new RegExp('^'+label+'$')}).locator('+ dd').innerText();
  assert.equal(await read('Guests'),'3');
  assert.equal(await read('Paid / COMP'),'2 / 1');
  const passes=panel.getByRole('link',{name:/^Ticket \d+ QR$/});
  assert.equal(await passes.count(),3);
  const ticket=panel.getByRole('link',{name:'Ticket 1 QR',exact:true});
  const qrPath=await ticket.getAttribute('href');
  const qr=await api(page.context(),qrPath);
  assert.equal(qr.status(),200);
  assert.equal(qr.headers()['content-type'],'image/png');
  assert.match(qr.headers()['cache-control'],/no-store/);
  assert.ok((await qr.body()).subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),'Expected a PNG ticket');
  const state=qa.prepare(`SELECT b.guests,b.paid,b.total,b.balance,b.source,b.status,
    (SELECT count(*) FROM receipts WHERE booking_id=b.id) entries,
    (SELECT sum(fee) FROM receipts WHERE booking_id=b.id) fee,
    (SELECT count(*) FROM tickets WHERE booking_id=b.id AND status='valid') valid,
    (SELECT count(*) FROM events WHERE action='booking.created' AND target=b.ref) events
    FROM bookings b WHERE b.ref=?`).get(ref);
  assert.deepEqual({...state},{guests:3,paid:totals.payment,total:totals.total,balance:totals.balance,
    source:'admin',status:'confirmed',entries:1,fee:totals.fee,valid:3,events:1});
  await floorContractCheck(page,choice.id,ref,true);
  await page.goto('/payments?ref='+ref);
  await main.getByRole('link',{name:'Review invoice lines'}).click();
  await main.getByRole('heading',{name:'Booking review'}).waitFor();
  await page.goto('/payments?ref='+ref);
  await button('Cancel Booking').click();
  await main.getByLabel('Cancellation reason').fill('Fictional party cancellation');
  await button('Confirm Cancellation').click();
  await main.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  await page.reload();
  await main.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  assert.equal((await api(page.context(),qrPath)).status(),404);
  assert.equal(qa.prepare("SELECT count(*) n FROM tickets t JOIN bookings b ON b.id=t.booking_id WHERE b.ref=? AND t.status='cancelled'").get(ref).n,3);
  assert.equal(qa.prepare('SELECT sum(r.amount+r.fee) gross FROM receipts r JOIN bookings b ON b.id=r.booking_id WHERE b.ref=?').get(ref).gross,totals.payment+totals.fee);
  console.log('Staff Standard mixed sale, receipt replay, private passes, Floor, invoice, cancellation and withdrawal passed');
  return {ref,show:choice.id,paid:totals.payment,fee:totals.fee,guests:3,comp:1,replayed:true};
}

export async function staffSaleRestart(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const sale=qa.prepare(`SELECT b.ref,b.guests,b.paid,b.status,r.fee,r.amount,
    (SELECT count(*) FROM tickets t WHERE t.booking_id=b.id AND t.status='cancelled') withdrawn,
    (SELECT min(id) FROM tickets t WHERE t.booking_id=b.id) ticket,
    (SELECT count(*) FROM tables t WHERE t.booking_id=b.id) claims
    FROM bookings b JOIN receipts r ON r.booking_id=b.id
      WHERE b.source='admin' AND b.imported=0 AND json_type(b.details,'$.staffSale')='object'
      ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(sale);
  assert.deepEqual([sale.status,sale.guests,sale.withdrawn,sale.fee,sale.amount,sale.claims],
    ['cancelled',3,3,1000,sale.paid,0]);
  const response=await api(page.context(),'/api/bookings/staff-sale?ref='+sale.ref+'&ticket='+sale.ticket);
  assert.equal(response.status(),404);
  await page.goto('/payments?ref='+sale.ref);
  await page.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Cancel Booking'}).count(),0);
  await page.getByRole('link',{name:'Back to booking'}).click();
  const panel=page.getByRole('dialog',{name:'Booking details'});
  await panel.getByText('Golden Circle: 2 Paid + 1 Media',{exact:true}).waitFor();
  assert.equal(await panel.getByRole('link',{name:/^Ticket \d+ QR$/}).count(),0);
  console.log('Restart retained staff sale, receipt, fee, COMP breakdown and ticket withdrawal.');
}
