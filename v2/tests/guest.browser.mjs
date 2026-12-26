import assert from 'node:assert/strict';

// Requires an already authenticated QA-only browser context and the 26 December snapshot.
async function prepareGuest(page) {
  const target = new URL('/book',page.url());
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
  await golden.click();
  await button('Continue').click();
  await main.getByLabel('First name').fill('Pat');
  await main.getByLabel('Last name').fill('Guest');
  await main.getByLabel('Email address').fill('pat@example.invalid');
  await main.getByLabel('Mobile number').fill('+27 82 123 4567');
  await main.getByRole('checkbox').check();
  const quote=await api(button('Review booking'));
  assert.equal(quote.qa,true,'Guest writes are permitted only on the QA server');
  assert.deepEqual([quote.summary.payment,quote.summary.fee,quote.summary.balance],[110000,1000,198000]);
  await button('Back').click();
  assert.equal(await main.getByLabel('Email address').inputValue(),'pat@example.invalid');
  await api(button('Review booking'));
  await main.getByRole('checkbox').check();
  return {main,button,api,quote};
}

export async function guestCheck(page) {
  const {main,button,api,quote}=await prepareGuest(page);
  const order=await api(main.getByRole('button',{name:/^Pay /}));
  assert.equal(order.tickets.length,2);
  assert.equal(order.tickets[0].name,'Pat Guest');
  await page.waitForURL(url=>url.searchParams.get('ref')===order.ref);
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await main.getByText('Canapés served: 17:30 to 18:30').waitFor();
  await main.getByText(/Ticket 2 of 2/).click();
  await main.getByRole('textbox',{name:'Guest name'}).fill('Alex Guest');
  const updated=await api(button('Save name'));
  assert.equal(updated.tickets[1].id,order.tickets[1].id);
  await page.reload();
  await main.getByText('Ticket 2 of 2 · Alex Guest').waitFor();
  await main.getByRole('link',{name:'My bookings'}).click();
  await main.getByLabel('Booking reference').fill(order.ref);
  await button('Find booking').click();
  await main.getByText('Ticket 1 of 2 · Pat Guest').waitFor();
  await main.getByText('Ticket 2 of 2 · Alex Guest').waitFor();
  return {ref:order.ref,show:quote.summary.showId,guests:2,total:order.total,paid:order.payment,fee:order.fee,balance:order.balance};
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
      if(keys.length===2) placed=await (await route.fetch({maxRedirects:0})).json();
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
  assert.equal(qa.prepare('SELECT count(*) n FROM receipts WHERE booking_id=? AND amount=? AND fee=?').get(booking.id,booking.paid,quote.summary.fee).n,1);
  assert.equal(qa.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.created'").get(placed.ref).n,1);
  await main.getByRole('link',{name:'Book another evening'}).click();
  await main.getByRole('heading',{name:'Book your evening'}).waitFor();
  assert.deepEqual(counts(),before.map((n,i)=>n+[1,1,2,1][i]));
}
