import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {promoRegisterCheck} from './register-promo.browser.mjs';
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
  const floor=await api(page.context(),'/api/floor?show='+choice.id);
  assert.equal(floor.status(),200);
  let plan=await floor.json();
  const code='QA '+randomUUID().slice(0,8);
  const table=async id=>{
    const response=await api(page.context(),'/api/floor',{method:'POST',headers:{origin:'http://localhost:4270'},
      data:{show:choice.id,key:randomUUID(),revision:plan.revision,action:'temporary',code,id,zone:'golden-circle',
        capacity:id?0:4,price:id?null:1372.51,disabled:!!id,note:''}});
    assert.equal(response.status(),200);
    plan=await response.json();
    return plan.units.find(t=>t.code===code);
  };
  const reserved=await table();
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
  await field('Paid').fill('3');
  const prices=main.getByRole('combobox',{name:'Staff pricing'});
  const selected=await prices.locator('option').filter({hasText:code}).getAttribute('value');
  await prices.selectOption(selected);
  assert.equal(await field('Paid').getAttribute('max'),'4');
  await field('First name').fill('Fictional');
  await field('Last name').fill('Party');
  await field('Email (optional)').fill('staff-sale@example.invalid');
  await field('Mobile (optional)').fill('+27 82 123 4567');
  await main.getByText('Add-Ons',{exact:true}).click();
  await main.getByRole('checkbox',{name:'Face Painting · Eye',exact:true}).check();
  await main.getByRole('spinbutton',{name:'Face Painting · Eye quantity'}).fill('2');
  const consent=main.locator('input[name=consent]');
  const agreement=main.locator('label').filter({has:page.locator('input[name=consent]')});
  assert.equal(await agreement.locator('span > span').textContent(),'I have read and agree to the Terms & Conditions, Booking Terms and Booking & Cancellation Policy.');
  assert.deepEqual(await agreement.locator('a').evaluateAll(a=>a.map(l=>l.getAttribute('href'))),
    ['terms-and-conditions','booking-terms','booking-and-cancellation-policy','privacy-policy'].map(slug=>'/book?policy='+slug));
  await consent.check();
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
  const quoted=result('review');
  await button('Review booking').click();
  const reviewed=await quoted;
  assert.equal(reviewed.status(),200);
  assert.equal((await reviewed.json()).total,137251*3+20000);
  await button('Pay now').waitFor();
  const sales=()=>qa.prepare('SELECT count(*) n FROM bookings WHERE show_id=?').get(choice.id).n;
  const count=sales();
  await table(reserved.id);
  const changed=result('pay');
  await button('Pay now').click();
  assert.equal((await changed).status(),409);
  await button('Review booking').waitFor();
  assert.equal(sales(),count);
  await field('Paid').fill('2');
  await field('COMP').fill('1');
  assert.equal(await prices.count(),0);
  console.log('Temporary price matched the selected table. Withdrawal before save prevented a stale payment.');
  const first=await review();
  assert.equal(first.addons,20000);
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
  await panel.getByRole('tab',{name:'Tickets',exact:true}).click();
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
  await staffZeroCheck(page,qa,choice.id);
  return {ref,show:choice.id,paid:totals.payment,fee:totals.fee,guests:3,comp:1,replayed:true};
}

export async function staffPromotion(page,percentage){
  assert.equal(process.env.Z2_QA,'1');
  const code='STAFF'+randomUUID().slice(0,8).toUpperCase();
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  await page.goto('/settings/promotions',{waitUntil:'networkidle'});
  await button('New promo code').click();
  const form=main.getByRole('form',{name:'Promotion'});
  await form.getByLabel('Promo code',{exact:true}).fill(code);
  await form.getByLabel('Internal name').fill('Fictional staff promotion');
  await form.getByLabel('Discount value').fill(String(percentage));
  await form.getByLabel('Usage limit').fill('1');
  await button('Save promo code').click();
  const card=main.getByRole('article').filter({hasText:code});
  await card.getByRole('button',{name:'Activate',exact:true}).click();
  await card.getByText('Active',{exact:true}).waitFor();
  return code;
}

async function staffZeroCheck(page,qa,show){
  const code=await staffPromotion(page,100);
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const field=name=>main.getByLabel(name,{exact:true});
  await page.goto('/bookings/new?show='+show);
  await field('Paid').fill('1');
  await field('First name').fill('Fictional');
  await field('Last name').fill('Discount');
  await field('Email (optional)').fill('staff-zero-'+code+'@example.invalid');
  await field('Promo code').fill(code.toLowerCase());
  await main.locator('input[name=consent]').check();
  await button('Review booking').click();
  await main.getByText('No payment required',{exact:true}).waitFor();
  await main.getByText('Discount · '+code,{exact:true}).waitFor();
  assert.equal(await button('Pay now').count(),0);
  await button('Confirm booking').click();
  await page.waitForURL(url=>url.pathname==='/bookings'&&!!url.searchParams.get('selected'));
  const ref=new URL(page.url()).searchParams.get('selected');
  const panel=page.getByRole('dialog',{name:'Booking details'});
  await panel.getByRole('heading',{name:'Fictional Discount'}).waitFor();
  await panel.getByRole('tab',{name:'Tickets',exact:true}).click();
  const qr=await panel.getByRole('link',{name:'Ticket 1 QR',exact:true}).getAttribute('href');
  assert.equal((await api(page.context(),qr)).status(),200);
  const read=()=>qa.prepare(`SELECT b.total,b.discount,b.subtotal,b.balance,b.paid,b.payment,b.status,r.amount,r.fee,
    p.state,(SELECT count(*) FROM checkout_holds h WHERE h.booking_id=b.id) holds,
    (SELECT count(*) FROM checkout_decisions d WHERE d.booking_id=b.id) decisions,
    (SELECT count(*) FROM receipts r WHERE r.booking_id=b.id) entries
    FROM bookings b JOIN receipts r ON r.booking_id=b.id JOIN promo_redemptions p ON p.booking_id=b.id
    WHERE b.ref=? AND p.code=?`).get(ref,code);
  const saved=read();
  assert.ok(saved.subtotal>0&&saved.discount===saved.subtotal);
  assert.deepEqual({...saved},{total:0,discount:saved.subtotal,subtotal:saved.subtotal,balance:0,paid:0,payment:'fully_paid',
    status:'confirmed',amount:0,fee:0,state:'confirmed',holds:0,decisions:0,entries:1});
  await promoRegisterCheck(page,ref,code);
  await page.goto('/bookings?selected='+ref);
  await panel.getByRole('tab',{name:'Payment',exact:true}).click();
  await panel.getByRole('link',{name:'Payments',exact:true}).click();
  await main.getByText('No payment required',{exact:true}).waitFor();
  assert.equal(await main.getByRole('link',{name:'Review invoice lines'}).count(),0);
  await button('Cancel Booking').click();
  await main.getByLabel('Cancellation reason').fill('Fictional zero value cancellation');
  await button('Confirm Cancellation').click();
  await main.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  assert.deepEqual({...read()},{...saved,status:'cancelled'});
  assert.equal((await api(page.context(),qr)).status(),404);
  console.log('R0 staff promotion, private pass, redemption reports, no payment or invoice and cancellation passed.');
}

export async function staffSaleRestart(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const sale=qa.prepare(`SELECT b.ref,b.guests,b.paid,b.status,r.fee,r.amount,
    (SELECT count(*) FROM tickets t WHERE t.booking_id=b.id AND t.status='cancelled') withdrawn,
    (SELECT min(id) FROM tickets t WHERE t.booking_id=b.id) ticket,
    (SELECT count(*) FROM tables t WHERE t.booking_id=b.id) claims
    FROM bookings b JOIN receipts r ON r.booking_id=b.id
      WHERE b.source='admin' AND b.imported=0 AND b.total>0 AND json_type(b.details,'$.staffSale')='object'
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
  await panel.getByRole('tab',{name:'Tickets',exact:true}).click();
  assert.equal(await panel.getByRole('link',{name:/^Ticket \d+ QR$/}).count(),0);
  console.log('Restart retained staff sale, receipt, fee, COMP breakdown and ticket withdrawal.');
  const zero=qa.prepare(`SELECT b.ref,r.code,r.state,(SELECT count(*) FROM receipts p WHERE p.booking_id=b.id AND p.amount=0 AND p.fee=0) entries
    FROM bookings b JOIN promo_redemptions r ON r.booking_id=b.id WHERE b.source='admin' AND b.imported=0
      AND b.status='cancelled' AND b.total=0 AND b.payment='fully_paid' AND b.subtotal=b.discount ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(zero&&zero.entries===1&&zero.state==='confirmed');
  await page.goto('/payments?ref='+zero.ref);
  await page.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  await page.getByText('No payment required',{exact:true}).waitFor();
  const comp=qa.prepare(`SELECT b.ref,b.guests,
    (SELECT count(*) FROM tickets WHERE booking_id=b.id AND status='cancelled') retired,
    (SELECT count(*) FROM floor_contract_claims WHERE booking_id=b.id) claims
    FROM bookings b WHERE b.source='admin' AND b.payment='comp_vip' AND b.status='cancelled'
      AND json_array_length(b.entitlements)=2 AND b.imported=0 ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(comp&&comp.guests===4&&comp.retired===5&&comp.claims===0);
  await page.goto('/bookings?selected='+comp.ref);
  await panel.getByText('Golden Circle: 2 Media / Middle Ring: 2 Tradex',{exact:true}).waitFor();
  const fixed=qa.prepare(`SELECT b.ref,b.paid,b.balance,b.guests FROM bookings b JOIN corporate_actions a ON a.booking=b.id
    WHERE a.action='increase' AND b.status='confirmed' AND b.imported=0 ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(fixed&&fixed.guests===5&&fixed.paid===357678&&!fixed.balance);
  await page.goto('/corporate?ref='+fixed.ref);
  await page.getByRole('heading',{name:'Digital tickets · 5',exact:true}).waitFor();
  const mixed=qa.prepare(`SELECT b.ref,r.code,r.state,b.balance,b.total,b.discount FROM bookings b
    JOIN promo_redemptions r ON r.booking_id=b.id WHERE b.source='corporate-direct' AND b.imported=0
      AND b.status='pending_payment' ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(mixed&&mixed.state==='confirmed'&&mixed.balance===mixed.total&&mixed.discount>0);
  await page.goto('/corporate?ref='+mixed.ref);
  await page.getByRole('heading',{name:'Digital tickets · 0',exact:true}).waitFor();
  await page.getByText(new RegExp('Discount '+mixed.code)).waitFor();
  const cancelled=qa.prepare(`SELECT b.ref,b.paid,b.total FROM bookings b JOIN cancellations c ON c.booking_id=b.id
    JOIN cancellation_reviews n ON n.booking_id=b.id WHERE b.source='corporate-direct' AND b.status='cancelled'
      AND json_extract(c.policy,'$.bookingKind')='corporate' AND json_extract(b.details,'$.corporatePaymentBasis')='invoice-paid'
      AND n.note='Fictional invoice evidence reviewed' ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(cancelled&&cancelled.paid===328157&&cancelled.total===cancelled.paid);
  await page.goto('/payments?ref='+cancelled.ref);
  await page.getByText(/Fictional invoice evidence reviewed ·/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Record payment'}).count(),0);
  const adjusted=qa.prepare(`SELECT b.ref,r.status,b.paid,b.balance FROM bookings b JOIN receipts r ON r.booking_id=b.id
    WHERE b.source='corporate-direct' AND b.status='confirmed' AND b.payment='fully_paid' AND r.status='deposit_paid'
    AND json_type(b.details,'$.operationalFinancialAgreement')='object' ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(adjusted&&adjusted.paid===302131&&!adjusted.balance);
  await page.goto('/corporate?ref='+adjusted.ref);
  await page.getByRole('heading',{name:'Digital tickets · 3',exact:true}).waitFor();
  console.log('Restart retained the revised obligation, original deposit, cancelled invoice and Accounts review.');
  console.log('Restart retained R0 correction, two-zone COMP withdrawal, Corporate passes and the unpaid invoice redemption.');
}
