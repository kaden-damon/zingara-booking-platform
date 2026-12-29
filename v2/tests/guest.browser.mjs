import {DatabaseSync} from 'node:sqlite';
import {forward} from './qa-browser.mjs';
import assert from 'node:assert/strict';

// Requires an already authenticated QA-only browser context and the 26 December snapshot.
async function prepareGuest(page,promotion,viaTent=false) {
  const target = new URL('/book?location=cape-town',page.url());
  assert.equal(target.origin,'http://localhost:4270');
  const main = page.getByRole('main');
  const button = name=>main.getByRole('button',{name,exact:true});
  const api = async buttonLocator=>{
    const response = page.waitForResponse(res=>res.url().endsWith('/api/book') && res.request().method()==='POST');
    await buttonLocator.click();
    const result=await response;
    assert.equal(result.status(),200);
    return result.json();
  };
  await page.goto(target.href);
  await main.getByText('Grounds Open · 17:00',{exact:true}).first().waitFor();
  await main.getByText('Show Starts · 19:30',{exact:true}).first().waitFor();
  await button('Next month').click();
  await main.locator('[data-date="2027-01-07"]').click();
  await main.locator('[data-show-id="196"]').click();
  // On the 26 December snapshot booking #20 fills the 7 January pair quota.
  // On subsequent runs prove the suggested alternative can actually be purchased.
  const golden = main.getByRole('button',{name:/Golden Circle/});
  if(await golden.isDisabled()) await main.getByRole('button',{name:/^Try /}).click();
  await main.getByText('Your ticket includes: A welcome drink and canapés on arrival. A decadent 3-course dinner and a 2½-hour show experience.',{exact:true}).waitFor();
  if(viaTent){
    await button('Enter the Tent').click();
    const tent=page.frameLocator('iframe[title="Enter the Tent"]');
    await tent.locator('#golden-circle').click();
    await tent.locator('#choose').click();
    await main.getByText('2 · Golden Circle',{exact:true}).waitFor();
  }else{
    await golden.click();
    await button('Continue').click();
  }
  await main.getByLabel('First name').fill('Pat');
  await main.getByLabel('Last name').fill('Guest');
  await main.getByLabel('Email address').fill('pat@example.invalid');
  await main.getByLabel('Mobile number').fill('+27 82 123 4567');
  await main.getByRole('checkbox').check();
  if(promotion)await main.getByLabel('Promo Code',{exact:true}).fill(promotion.code);
  const quote=await api(button('Review booking'));
  assert.equal(quote.qa,true,'Guest writes are permitted only on the QA server');
  if(promotion){
    const remaining=308000-promotion.discount;
    const paid=Math.min(110000,remaining);
    assert.deepEqual([quote.summary.discount,quote.summary.payment,quote.summary.fee,quote.summary.balance],
      [promotion.discount,paid,remaining?1000:0,remaining-paid]);
  }else assert.deepEqual([quote.summary.payment,quote.summary.fee,quote.summary.balance],[110000,1000,198000]);
  for(const text of [
    'Payment and gratuity:',
    'A deposit of R550 per guest is required to secure your booking. The remaining ticket balance, plus additional drinks and a discretional gratuity on dinner and drinks, is payable on the night',
    'Should you wish to settle your booking in full upfront, please contact our Box Office directly.',
    'Box Office: boxoffice@zingara.co.za · 021 891 0448',
    'No children under 13 will be admitted. Guests aged 13–18 require parental guidance.',
  ])await main.getByText(text,{exact:true}).waitFor();
  const agreement=main.locator('label').filter({has:page.getByRole('checkbox')});
  assert.equal((await agreement.textContent()).trim(),'I have read and agree to the Terms & Conditions, Booking Terms and Booking & Cancellation Policy.');
  assert.deepEqual(await agreement.locator('a').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href'))),
    ['/book?policy=terms-and-conditions','/book?policy=booking-terms','/book?policy=booking-and-cancellation-policy']);
  await main.getByText('Your evening',{exact:true}).click();
  await main.getByText('Canapés served: 17:30 to 18:30',{exact:true}).waitFor();
  await main.getByText('Accepted Secure Payment Methods',{exact:true}).click();
  const logos=main.locator('img[src^="/brand/payment/"]');
  assert.equal(await logos.count(),7);
  await logos.evaluateAll(nodes=>Promise.all(nodes.map(node=>node.decode())));
  await button('Back').click();
  assert.equal(await main.getByLabel('Email address').inputValue(),'pat@example.invalid');
  await api(button('Review booking'));
  await main.getByRole('checkbox').check();
  return {main,button,api,quote};
}

export async function purchaseWithPromo(page,code,discountCents){
  const {main,api,quote}=await prepareGuest(page,{code,discount:discountCents});
  await main.getByText('Discount',{exact:true}).waitFor();
  const order=await api(main.getByRole('button',{name:quote.summary.total?/^Pay /:/^Book$/}));
  assert.equal(order.total,308000-discountCents);
  assert.equal(order.promoCode,code);
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await main.getByText(/Ticket 2 of 2/).click();
  await main.getByRole('img',{name:'Admission QR for ticket 2'}).waitFor();
  return {ref:order.ref,show:quote.summary.showId};
}

async function lookupCheck(page,ref){
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const contact=mode=>main.getByRole('textbox',{name:mode,exact:true});
  const failure=main.getByText("We couldn't locate a booking matching those details.",{exact:true});
  await page.goto('/find-booking?reference='+ref.toLowerCase()+'&location=Cape+Town');
  await main.getByRole('heading',{name:'Find a booking'}).waitFor();
  await main.getByText('Both fields must match your booking record.',{exact:true}).waitFor();
  await main.getByRole('form',{name:'Find My Booking'}).waitFor();
  assert.equal(await contact('Booking Reference').inputValue(),ref);
  assert.equal(await main.getByText(/Ticket 1 of 2/).count(),0);
  assert.equal(await button('Reference').count(),0);
  await contact('Email Address').fill('pat@example.invalid');
  await button('Find Booking').click();
  await main.getByText('Ticket 2 of 2 · Alex Guest').waitFor();
  for(const [mode,contactValue,venue] of [
    ['Email Address','pat@example.invalid','johannesburg'],
    ['Email Address','PAT@example.invalid','cape-town'],
    ['Mobile Number','0821234567','cape-town']
  ]){
    await page.goto('/book?mine=1&venue='+venue);
    await button(mode).click();
    await contact('Booking Reference').fill(ref.toLowerCase());
    if(venue==='cape-town'){
      await contact(mode).fill(mode==='Email Address'?'not-pat@example.invalid':'0820000000');
      await button('Find Booking').click();
      await failure.waitFor();
    }
    await contact(mode).fill(contactValue);
    await button('Find Booking').click();
    if(venue==='johannesburg')await failure.waitFor();
    else await main.getByText('Ticket 2 of 2 · Alex Guest').waitFor();
    assert.doesNotMatch(page.url(),/example|082123|%40|[?&]contact=/i);
  }
  console.log('Owned lookup passed. Contact and venue denials, email, mobile and original ticket readback.');
}
export async function guestCheck(page,viaTent=false) {
  const {main,button,api,quote}=await prepareGuest(page,undefined,viaTent);
  const order=await api(main.getByRole('button',{name:/^Pay /}));
  assert.equal(order.tickets.length,2);
  assert.equal(order.tickets[0].name,'Pat Guest');
  await page.waitForURL(url=>url.searchParams.get('ref')===order.ref);
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await main.getByText('Canapés served: 17:30 to 18:30').waitFor();
  await main.getByText('Your deposit of R550 per person secures your booking, the balance of your ticket price plus additional drinks and gratuity on dinner and drinks is payable on the night.',{exact:true}).waitFor();
  await main.getByText('A welcome drink and canapés on arrival.',{exact:true}).waitFor();
  await main.getByText(/Ticket 2 of 2/).click();
  const qr=main.getByRole('img',{name:'Admission QR for ticket 2'});
  await qr.waitFor();
  assert.equal(await qr.evaluate(async img=>{await img.decode();return img.naturalWidth>=192}),true);
  assert.equal(await main.locator('code').count(),0);
  await button('Show ticket code').click();
  assert.equal(await main.locator('code').evaluate(node=>node.textContent.startsWith('Z2-')),true);
  await button('Hide ticket code').click();
  assert.equal(await main.locator('code').count(),0);
  await main.getByRole('textbox',{name:'Guest name'}).fill('Alex Guest');
  await main.getByRole('textbox',{name:'Guest email (optional)'}).fill('alex@example.invalid');
  await main.getByRole('textbox',{name:'Guest mobile (optional)'}).fill('+27 82 123 4567');
  const updated=await api(button('Save ticket'));
  assert.equal(updated.tickets[1].id,order.tickets[1].id);
  await main.getByText('Ticket saved.',{exact:true}).waitFor();
  await qr.waitFor({state:'detached'});
  await page.reload();
  await main.getByText('Ticket 2 of 2 · Alex Guest').click();
  assert.equal(await main.getByRole('textbox',{name:'Guest email (optional)'}).inputValue(),'alex@example.invalid');
  assert.equal(await main.getByRole('textbox',{name:'Guest mobile (optional)'}).inputValue(),'+27821234567');
  await main.getByRole('link',{name:'My bookings'}).click();
  await main.getByLabel('Booking reference').fill('INVALID');
  await button('Find booking').click();
  await main.getByRole('alert').filter({hasText:'No matching booking found.'}).waitFor();
  await main.getByLabel('Booking reference').fill(order.ref.toLowerCase());
  await main.getByRole('alert').filter({hasText:'No matching booking found.'}).waitFor({state:'hidden'});
  await button('Find booking').click();
  await main.getByText('Ticket 1 of 2 · Pat Guest').waitFor();
  await main.getByText('Ticket 2 of 2 · Alex Guest').waitFor();
  await lookupCheck(page,order.ref);
  return {ref:order.ref,show:quote.summary.showId,guests:2,total:order.total,paid:order.payment,fee:order.fee,balance:order.balance};
}

// Inject a ticket failure only into the dedicated QA copy. No browser switch
// or public API accepts test outcomes or bypasses checkout.
export async function issuanceRecoveryCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const file=qa.prepare('PRAGMA database_list').get().file;
  assert.match(file,/\/\.state\/qa\.sqlite$/);
  const {main,button}=await prepareGuest(page);
  const evidence=()=>['checkout_holds','checkout_decisions','receipts','tickets','outbox'].map(t=>qa.prepare('SELECT count(*) n FROM '+t).get().n);
  const before=evidence();
  const change=()=>evidence().map((n,i)=>n-before[i]);
  const inject=new DatabaseSync(file);
  try{
    inject.exec("CREATE TRIGGER qa_ticket_failure BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT,'QA interrupted issue'); END;");
    try{
      await main.getByRole('button',{name:/^Pay /}).click();
      await button('Finish booking').waitFor();
      assert.deepEqual(change(),[1,1,0,0,0]);
    }finally{inject.exec("DROP TRIGGER qa_ticket_failure");}
  }finally{inject.close()}
  await page.reload();
  await button('Finish booking').click();
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await main.getByText('Ticket 1 of 2 · Pat Guest').waitFor();
  assert.deepEqual(change(),[1,1,1,2,2]);
  await page.reload();
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  assert.deepEqual(change(),[1,1,1,2,2]);
}

export async function guestRecoveryCheck(page,qa) {
  const {main,button,api,quote}=await prepareGuest(page);
  const pay=main.getByRole('button',{name:/^Pay /});
  const counts=()=>['bookings','receipts','tickets','outbox'].map(t=>qa.prepare('SELECT count(*) n FROM '+t).get().n);
  const before=counts();
  const keys=[];
  let placed;
  const intercept=async route=>{
    const body=route.request().postDataJSON();
    if(body.action==='place'){
      keys.push(body.key);
      // First attempt never reaches the server. The second commits but loses its reply.
      if(keys.length===2) placed=await (await forward(route)).json();
      return route.abort('failed');
    }
    if(body.action==='recover' && keys.length===2)return route.abort('failed');
    return route.fallback();
  };
  const pending=()=>page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('z2.booking.')).map(k=>sessionStorage.getItem(k)));
  await page.route('**/api/book',intercept);
  try {
    await pay.click();
    await main.getByRole('alert').filter({hasText:'Connection lost'}).waitFor();
    assert.deepEqual(counts(),before);
    await button('Back').click();
    await api(button('Review booking'));
    await main.getByRole('checkbox').check();
    await pay.click();
    await button('Check booking').waitFor();
    assert.equal(keys.length,2);
    assert.match(keys[0],/^[a-f0-9-]{36}$/);
    assert.equal(keys[0],keys[1]);
    assert.deepEqual(await pending(),[keys[0]]);
    assert.ok(placed?.ref);
  } finally {
    await page.unroute('**/api/book',intercept);
  }
  await page.reload();
  await page.waitForURL(url=>url.searchParams.get('ref')===placed.ref);
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await main.getByText('Ticket 1 of 2 · Pat Guest').waitFor();
  assert.deepEqual(await pending(),[]);
  const booking=qa.prepare('SELECT id,paid FROM bookings WHERE ref=?').get(placed.ref);
  assert.equal(booking.paid,quote.summary.payment);
  assert.deepEqual(qa.prepare('SELECT topic FROM outbox WHERE booking_id=? ORDER BY id').all(booking.id).map(r=>r.topic),
    ['booking-confirmation','payment-received']);
  assert.equal(qa.prepare('SELECT count(*) n FROM receipts WHERE booking_id=? AND amount=? AND fee=?').get(booking.id,booking.paid,quote.summary.fee).n,1);
  assert.equal(qa.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.created'").get(placed.ref).n,1);
  await main.getByRole('link',{name:'Book',exact:true}).click();
  await main.getByRole('heading',{name:'Step Into Zingara'}).waitFor();
  assert.deepEqual(counts(),before.map((n,i)=>n+[1,1,2,2][i]));
}

// Requires a fresh, isolated two-ticket booking owned by this authenticated actor.
export async function ticketDocumentsCheck(page,ref) {
  assert.equal(process.env.Z2_QA,'1');
  assert.match(ref,/^ZNG-[A-Z0-9]{6}$/);
  assert.equal(new URL(page.url()).origin,'http://localhost:4270');
  const main=page.getByRole('main');
  await page.goto('/book?ref='+ref);
  await main.getByText(/Ticket 2 of 2/).click();
  const download=async(name,filename,mime,prefix)=>{
    const [file,response]=await Promise.all([
      page.waitForEvent('download'),
      page.waitForResponse(r=>r.url().endsWith('/api/book') && r.request().method()==='POST' && r.request().postDataJSON().action==='download'),
      main.getByRole('button',{name,exact:true}).click(),
    ]);
    try {
      assert.equal(response.status(),200);
      assert.equal(response.headers()['content-type'],mime);
      assert.match(response.headers()['cache-control'],/private/);
      assert.match(response.headers()['cache-control'],/no-store/);
      assert.equal(file.suggestedFilename(),filename);
      const stream=await file.createReadStream();
      let length=0,magic='';
      for await(const chunk of stream) {
        if(!length)magic=chunk.subarray(0,prefix.length).toString('ascii');
        length+=chunk.length;
      }
      assert.equal(magic,prefix);
      assert.ok(length>10_000);
    } finally {await file.delete();}
  };
  await download('Download Ticket',ref+'-02.pdf','application/pdf','%PDF-');
  await download('Download All Tickets',ref+'-All-Tickets.zip','application/zip','PK');
  await main.getByText(/Ticket 2 of 2/).click();
  await main.getByRole('img',{name:'Admission QR for ticket 2'}).waitFor({state:'detached'});
}
