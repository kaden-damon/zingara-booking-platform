import assert from 'node:assert/strict';
import {api,forward} from './qa-browser.mjs';

export async function registerCheck(page,qa){
  const secondary=qa.prepare(`SELECT b.ref,b.show_id,b.payment,s.venue,json_extract(e.value,'$.pax') pax
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN json_each(b.entitlements) e
    WHERE b.archived=0 AND b.source='corporate-direct' AND b.zone<>'middle-ring'
      AND json_extract(e.value,'$.zoneId')='middle-ring' AND b.imported=1 LIMIT 1`).get();
  assert.ok(secondary);
  const archived=qa.prepare('SELECT ref FROM bookings WHERE archived=1 ORDER BY id DESC LIMIT 1').get();
  const apply=()=>page.getByRole('button',{name:'Apply',exact:true}).click();
  const search=page.getByLabel('Booking reference or guest');
  const dialog=page.getByRole('dialog');
  await page.goto('/bookings');
  await search.fill(secondary.ref);
  for(const [name,id] of [['Booking type','corporate'],['Venue',secondary.venue],['Performance',String(secondary.show_id)],
    ['Payment',secondary.payment],['Seating','middle-ring']]){
    await page.getByRole('combobox',{name,exact:true}).selectOption(id);
  }
  await apply();
  await page.waitForURL(url=>url.searchParams.get('kind')==='corporate');
  await page.getByText(secondary.ref,{exact:true}).click();
  const tab=name=>dialog.getByRole('tab',{name,exact:true});
  await tab('Booking').press('ArrowRight');
  await dialog.getByRole('tabpanel',{name:'Payment'}).waitFor();
  assert.equal(await dialog.getByRole('tabpanel').count(),1);
  await tab('Payment').press('End');
  await dialog.getByRole('region',{name:'Booking activity'}).waitFor();
  await tab('Activity').press('Home');
  await dialog.getByRole('tabpanel',{name:'Booking'}).waitFor();
  const middle=dialog.locator('dt').filter({hasText:'Middle Ring'});
  assert.equal(await middle.locator('+ dd').innerText(),secondary.pax+' '+(secondary.pax===1?'guest':'guests'));
  await page.getByRole('button',{name:'Close booking'}).click();
  await page.waitForURL(url=>!url.searchParams.has('selected'));
  await page.getByRole('combobox',{name:'Booking type'}).selectOption('standard');
  await apply();
  await page.getByText('No matching bookings',{exact:true}).waitFor();
  await page.goto('/bookings');
  await search.fill(archived.ref.toLowerCase());
  await apply();
  await page.getByText(archived.ref,{exact:true}).click();
  await dialog.getByText(/· Archived/).waitFor();
}

// Run after guestCheck on the isolated synthetic namespace only.
export async function registerEditCheck(page,qa){
  const base='http://localhost:4270';
  const verify=await page.goto('/bookings');
  assert.equal(verify.headers()['x-z2-qa'],'1');
  const order=qa.prepare(`SELECT b.ref,b.id,b.show_id FROM bookings b JOIN guest_orders g ON g.booking_id=b.id
    JOIN customers c ON b.customer_id=c.id
    WHERE g.actor='owner' AND b.imported=0 AND b.archived=0 AND c.name='Pat Guest'
    AND b.status='confirmed' AND b.guests=2 ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(order,'Create a new synthetic owner booking before the register check.');
  const url='/bookings?selected='+order.ref;
  const dialog=p=>p.getByRole('dialog',{name:'Booking details'});
  const button=(p,name)=>dialog(p).getByRole('button',{name,exact:true});
  // Controlled textareas update their text node. Match the accessible name
  // of the control instead of the text content of its enclosing label.
  const field=(p,name)=>dialog(p).getByRole('textbox',{name,exact:true});
  const open=async (p,destination=url)=>{
    const r=await p.goto(destination);
    assert.equal(r.headers()['x-z2-qa'],'1');
    await button(p,'Edit details').click();
    await field(p,'Attending guest').waitFor();
  };
  const save=async(p,status)=>{
    const waiting=p.waitForResponse(r=>r.url()===base+'/api/bookings'&&r.request().method()==='POST');
    await button(p,'Save changes').click();
    assert.equal((await waiting).status(),status);
    if(status===200)await dialog(p).getByText('Changes saved',{exact:true}).waitFor();
  };
  const finance=()=>qa.prepare(`SELECT guests,total,paid,balance,payment,addons,customer_id,
    (SELECT count(*) FROM tickets WHERE booking_id=b.id) tickets,
    (SELECT sum(amount) FROM receipts WHERE booking_id=b.id) receipts
    FROM bookings b WHERE id=?`).get(order.id);
  const events=()=>qa.prepare("SELECT count(*) n FROM events WHERE target=? AND action='booking.metadata-edit'").get(order.ref).n;
  const before=finance(), prior=events();
  const peer=await page.context().newPage();
  const original=page.viewportSize();
  const mark='Aisle seat '+String(prior+1);
  try{
    await open(page);
    await field(page,'Attending guest').fill('Rae Example');
    await field(page,'Dietary needs and other requests').fill('Vegetarian meal '+String(prior+1));
    await field(page,'Email address').fill('register-review@example.invalid');
    await open(peer);
    await button(peer,'Resume / Reclaim').waitFor();
    assert.equal(await field(peer,'Operational notes').isDisabled(),true);
    await button(peer,'Resume / Reclaim').click();
    await field(peer,'Operational notes').fill(mark);
    await save(page,409);
    await button(page,'Check access').click();
    await button(page,'Resume / Reclaim').click();
    assert.equal(await field(page,'Attending guest').inputValue(),'Rae Example');
    assert.equal(events(),prior);
    await page.route('**/api/bookings',async r=>{
      const result=await forward(r);
      assert.equal(result.status(),200);
      return r.abort('failed');
    },{times:1});
    await button(page,'Save changes').click();
    await dialog(page).getByRole('alert').filter({hasText:'Save could not be confirmed'}).waitFor();
    assert.equal(await field(page,'Attending guest').inputValue(),'Rae Example');
    assert.equal(events(),prior+1);
    const released=page.waitForResponse(r=>r.url()===base+'/api/bookings/locks'&&r.request().postDataJSON()?.action==='release');
    await save(page,200);
    assert.equal((await released).status(),200);
    assert.equal(events(),prior+1);
    await save(peer,409);
    await button(peer,'Check access').click();
    await save(peer,409);
    await button(peer,'Review my changes').click();
    assert.equal(await field(peer,'Attending guest').inputValue(),'Rae Example');
    assert.equal(await field(peer,'Operational notes').inputValue(),mark);
    await save(peer,200);
    assert.equal(events(),prior+2);
    assert.deepEqual(finance(),before);
    await page.reload();
    await dialog(page).getByText(mark,{exact:true}).waitFor();
    await page.getByRole('tab',{name:'Activity',exact:true}).click();
    const history=dialog(page).getByRole('region',{name:'Booking activity'});
    await history.locator('summary').first().click();
    await history.getByText('After · '+mark,{exact:true}).waitFor();
    const floor=await api(page.context(),'/api/floor?show='+order.show_id);
    assert.equal(floor.status(),200);
    assert.ok((await floor.json()).parties.some(p=>p.ref===order.ref&&p.name==='Rae Example'));
    await page.goto('/book?ref='+order.ref);
    await page.getByText('Ticket 1 of 2 · Rae Example').waitFor();
    const imported=qa.prepare(`SELECT * FROM bookings WHERE imported=1 AND archived=0 AND source='corporate-direct'
      AND json_array_length(entitlements)>0 ORDER BY id DESC LIMIT 1`).get();
    assert.ok(imported);
    await page.setViewportSize({width:390,height:844});
    await open(page,'/bookings?selected='+imported.ref);
    assert.equal(await dialog(page).evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    const note='Check access · '+String(qa.prepare('SELECT max(id) n FROM events').get().n);
    await field(page,'Operational notes').fill(note);
    await save(page,200);
    await page.reload();
    await dialog(page).getByText(note,{exact:true}).waitFor();
    assert.deepEqual(qa.prepare('SELECT * FROM bookings WHERE id=?').get(imported.id),imported);
    await page.goto('/bookings?q='+order.ref+'&status=confirmed&source=customer_public');
    await page.getByText('1 result',{exact:true}).waitFor();
    await page.getByRole('link',{name:'Report',exact:true}).click();
    await page.getByRole('heading',{name:'Booking report',exact:true}).waitFor();
    const params=new URL(page.url()).searchParams;
    assert.deepEqual([params.get('q'),params.get('source'),params.get('status')],[order.ref,'customer_public','confirmed']);
    await page.getByRole('link',{name:'Edit booking filters',exact:true}).click();
    await page.getByRole('button',{name:'Search & filters'}).click();
    await page.locator('summary').filter({hasText:/^Add-ons$/}).click();
    for(const name of ['Kosher','Strictly Halaal']){
      await page.getByRole('checkbox',{name,exact:true}).check();
    }
    await page.getByRole('button',{name:'Apply',exact:true}).click();
    await page.getByText('No matching bookings',{exact:true}).waitFor();
    await page.getByRole('link',{name:'Report',exact:true}).click();
    await page.getByText('No matching bookings.',{exact:true}).waitFor();
    assert.deepEqual(JSON.parse(new URL(page.url()).searchParams.get('addons')).sort(),['kosher','strictly halaal']);
  }finally{
    await peer.close();
    if(original)await page.setViewportSize(original);
  }
}

export async function registerTransferCheck(page,qa){
  const order=qa.prepare(`SELECT b.ref,b.id,b.show_id FROM bookings b JOIN guest_orders g ON g.booking_id=b.id
    JOIN customers c ON b.customer_id=c.id
    WHERE g.actor='owner' AND b.imported=0 AND b.archived=0 AND c.name='Pat Guest'
    AND b.status='confirmed' AND b.guests=2
    AND NOT EXISTS(SELECT 1 FROM tickets t WHERE t.booking_id=b.id AND t.status<>'valid')
    ORDER BY EXISTS(SELECT 1 FROM tables t WHERE t.booking_id=b.id) DESC,b.id DESC LIMIT 1`).get();
  assert.ok(order);
  const before=()=>['SELECT guests,total,paid,balance,payment,details FROM bookings WHERE id=?',
    'SELECT * FROM receipts WHERE booking_id=? ORDER BY id','SELECT * FROM tickets WHERE booking_id=? ORDER BY id']
    .map(sql=>qa.prepare(sql).all(order.id));
  const evidence=before();
  const r=await page.goto('/bookings?selected='+order.ref);
  assert.equal(r.headers()['x-z2-qa'],'1');
  const dialog=page.getByRole('dialog',{name:'Booking details'});
  await dialog.getByRole('button',{name:'Change performance',exact:true}).click();
  const choices=dialog.getByRole('combobox',{name:'Destination performance',exact:true});
  await choices.waitFor();
  const ids=await choices.locator('option').evaluateAll(options=>options.map(o=>Number(o.value)).filter(Boolean));
  const dest=qa.prepare(`SELECT s.id FROM shows s LEFT JOIN bookings b ON b.show_id=s.id AND b.archived=0
      AND b.status IN ('confirmed','pending_payment','new','checked_in')
    WHERE s.id IN (SELECT value FROM json_each(?)) AND s.status='active'
    GROUP BY s.id HAVING count(*) FILTER(WHERE b.guests=2)<20 ORDER BY coalesce(sum(b.guests),0),s.id LIMIT 1`)
    .get(JSON.stringify(ids)).id;
  const wait=page.waitForResponse(res=>res.url().endsWith('/api/bookings/transfer')&&res.request().method()==='POST');
  await choices.selectOption(String(dest));
  await dialog.getByRole('button',{name:'Move booking',exact:true}).click();
  const saved=await wait;
  assert.equal(saved.status(),200);
  await dialog.getByRole('status').filter({hasText:'Moved to'}).waitFor();
  await page.reload();
  await dialog.getByText('Performance changed',{exact:true}).first().waitFor();
  assert.deepEqual(before(),evidence);
  assert.equal(qa.prepare('SELECT show_id FROM bookings WHERE id=?').get(order.id).show_id,dest);
  assert.equal(qa.prepare("SELECT json_extract(summary,'$.showId') id FROM guest_orders WHERE booking_id=?").get(order.id).id,dest);
  assert.equal(qa.prepare('SELECT count(*) n FROM tables WHERE booking_id=? AND show_id<>?').get(order.id,dest).n,0);
  for(const id of [order.show_id,dest]){
    const response=await api(page.context(),'/api/floor?show='+id);
    assert.equal(response.status(),200);
    assert.equal((await response.json()).parties.some(row=>row.ref===order.ref),id===dest);
  }
  await page.goto('/book?ref='+order.ref);
  await page.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  await page.getByText(/Ticket 1 of 2/).waitFor();
}
