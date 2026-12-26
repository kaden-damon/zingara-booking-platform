import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import QRCode from 'qrcode';
import {sample,incomplete} from './imported-codes.mjs';
import {pwaCameraCheck} from './pwa-camera.mjs';

export async function importedCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const initial=await page.goto('/arrivals');
  assert.equal(initial.headers()['x-z2-qa'],'1');
  assert.equal(initial.status(),200);
  assert.ok(String(qa.prepare('PRAGMA database_list').get()?.file).endsWith('/.state/qa.sqlite'));
  const fixture=()=>qa.prepare("SELECT id,show_id FROM bookings WHERE imported=1 AND ref=?").get(sample.ref);
  if(!fixture())execFileSync(process.execPath,['--import','tsx','tests/imported-seed.ts','isolated-browser'],{stdio:'pipe'});
  const {id,show_id:show}=fixture();
  const original=()=>qa.prepare(`SELECT b.status,b.paid,b.balance,b.payment,b.total,t.id,t.status ticket,
    r.amount,r.fee,r.status receipt FROM bookings b JOIN tickets t ON t.booking_id=b.id
    JOIN receipts r ON r.booking_id=b.id WHERE b.id=? ORDER BY t.id`).all(id);
  const count=()=>qa.prepare('SELECT count(*) n FROM admissions WHERE booking_id=?').get(id).n;
  const evidence=original();
  assert.equal(evidence.length,2);
  assert.equal(count(),0);
  const saved=page.viewportSize();
  const button=name=>page.getByRole('button',{name,exact:true});
  const input=page.getByLabel('Ticket code or booking reference');
  const submit=async(code,key='Enter')=>{
    await input.fill(code);
    await input.press(key);
  };
  try{
    await page.setViewportSize({width:390,height:844});
    await page.goto('/arrivals?show='+show,{waitUntil:'networkidle'});
    await submit(incomplete);
    await page.getByRole('alert').filter({hasText:'Imported ticket evidence'}).waitFor();
    await submit(sample.ref);
    await page.getByRole('alert').filter({hasText:'original individual'}).waitFor();
    assert.equal(count(),0);
    await pwaCameraCheck(page,show);
    assert.equal(count(),0,'Scanning must never admit a guest.');
    await button('Check in ticket 1').waitFor();
    const badge=page.getByText(/^Balance Due/);
    const expected=new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2}).format(1400);
    assert.equal((await badge.innerText()).replace(/\s/g,''),'BalanceDue·'+expected.replace(/\s/g,''));
    assert.equal(await badge.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 191, 73)');
    assert.equal(await page.getByRole('button',{name:/^Check in all/}).count(),0);
    assert.equal(await button('Check in ticket 2').count(),0);
    await button('Check in ticket 1').click();
    await page.getByText('1 of 2 checked in').waitFor();
    assert.equal(count(),1);
    await page.reload({waitUntil:'networkidle'});
    const image={name:'fixture.png',mimeType:'image/png',buffer:await QRCode.toBuffer(sample.codes[0],{width:384,margin:4})};
    await page.locator('input[type=file]').setInputFiles(image);
    await page.getByText(/Duplicate admission blocked/).waitFor();
    assert.equal(count(),1);
    assert.equal(await button('Check in ticket 1').count(),0);
    await submit(sample.codes[1],'Tab');
    await button('Check in ticket 2').click();
    await page.getByText('2 of 2 checked in').waitFor();
    await page.getByRole('link',{name:'Daily manifest'}).click();
    const list=page.getByRole('region',{name:'Manifest bookings'});
    await list.getByText(/2 of 2 checked in/).waitFor();
    await list.getByText(/Imported · Unreconciled/).waitFor();
    await list.getByRole('link').filter({hasText:sample.ref}).click();
    await page.getByRole('tab',{name:'Activity',exact:true}).click();
    const activity=page.getByRole('region',{name:'Booking activity'});
    await activity.getByText('Ticket admitted',{exact:true}).first().waitFor();
    assert.equal(await activity.getByText('Ticket admitted',{exact:true}).count(),2);
    assert.equal(count(),2);
    assert.deepEqual(original(),evidence);
    await button('Close booking').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    console.log('Imported tickets passed. Incomplete evidence refused, two original identities, one admission each, amber amount, manifest, immutable source rows.');
  }finally{await page.setViewportSize(saved);}
}

export async function importedRestart(page,qa){
  const party=qa.prepare("SELECT id,show_id,balance FROM bookings WHERE imported=1 AND ref=?").get(sample.ref);
  assert.equal(party.balance,140000);
  await page.goto('/arrivals?show='+party.show_id,{waitUntil:'networkidle'});
  const field=page.getByLabel('Ticket code or booking reference');
  await field.fill(sample.codes[0]);
  await field.press('Enter');
  await page.getByText(/Duplicate admission blocked/).waitFor();
  assert.equal(await page.getByRole('button',{name:/^Check in ticket/}).count(),0);
  assert.equal(qa.prepare('SELECT count(*) n FROM admissions WHERE booking_id=?').get(party.id).n,2);
  assert.equal(qa.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='valid'").get(party.id).n,2);
  console.log('Restart passed for imported duplicate prevention, two retained entries, original ticket states and outstanding balance');
}
