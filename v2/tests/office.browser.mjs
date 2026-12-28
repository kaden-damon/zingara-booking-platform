import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import ExcelJS from 'exceljs';
import {api,forward} from './qa-browser.mjs';

export async function officeCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const base='http://localhost:4270';
  const go=async path=>{
    const r=await page.goto(path,{waitUntil:'networkidle'});
    assert.equal(r.headers()['x-z2-qa'],'1');
    assert.equal(r.status(),200);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  };
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const status=async(fn,path)=>{
    const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===base+path);
    await fn();assert.equal((await result).status(),200);
  };
  const ctx=page.context();
  const order=qa.prepare(`SELECT b.id,b.ref,b.balance,b.paid,b.total,b.show_id,b.status FROM bookings b
    JOIN guest_orders o ON o.booking_id=b.id WHERE b.imported=0 AND b.archived=0 AND b.balance>0
    AND b.payment='deposit_paid' AND b.status IN ('confirmed','checked_in') AND o.actor='owner'
    ORDER BY b.status='checked_in' DESC,b.id DESC LIMIT 1`).get();
  assert.ok(order);
  const {id,ref}=order;
  const payment='/payments?ref='+ref;
  const receipts=()=>qa.prepare('SELECT amount,fee FROM receipts WHERE booking_id=? ORDER BY id').all(id);
  const tickets=()=>qa.prepare('SELECT id,status FROM tickets WHERE booking_id=? ORDER BY id').all(id);
  const population=tickets(),prior=receipts();
  await go(payment);
  await main.getByRole('heading',{name:'Record an EFT'}).waitFor();
  const amount=main.getByLabel('Amount received (R)');
  await amount.fill((order.balance/100+1).toFixed(2));
  await main.getByLabel('Bank reference').fill(randomUUID());
  await page.getByLabel('Evidence note',{exact:true}).fill('Fictional statement checked');
  await page.getByLabel('I confirm this EFT was received.').check();
  await button('Record payment').click();
  await main.getByRole('alert').filter({hasText:'exceeds'}).waitFor();
  assert.deepEqual(receipts(),prior);
  await amount.fill((order.balance/100).toFixed(2));
  let applied;
  await page.route('**/api/bookings/payment',async route=>{
    applied=await forward(route);
    await route.abort('failed');
  },{times:1});
  await button('Record payment').click();
  await main.getByRole('alert').filter({hasText:'could not be confirmed'}).waitFor();
  assert.equal(applied.status(),200);
  await status(()=>button('Record payment').click(),'/api/bookings/payment');
  await main.getByText('Paid in full',{exact:true}).waitFor();
  await page.reload();
  await main.getByText('Paid in full',{exact:true}).waitFor();
  const saved=qa.prepare('SELECT paid,balance,status,payment FROM bookings WHERE id=?').get(id);
  assert.deepEqual({...saved},{paid:order.total,balance:0,status:order.status,payment:'fully_paid'});
  assert.equal(receipts().length,prior.length+1);
  assert.deepEqual({...receipts().at(-1)},{amount:order.balance,fee:0});
  assert.deepEqual(tickets(),population);
  await go('/book?ref='+ref);
  await main.getByText('Your tickets are paid in full. Additional drinks and a discretional gratuity on dinner and drinks are payable on the night.',{exact:true}).waitFor();
  await go('/reports?q='+ref);
  await main.getByRole('heading',{name:'Booking report'}).waitFor();
  for(const label of ['CSV','Excel']){
    const saved=page.waitForEvent('download');
    await button(label).click();
    const download=await saved;
    const file=await download.path();
    assert.ok(file);
    if(label==='CSV'){
      const csv=readFileSync(file,'utf8').trim().split('\r\n');
      assert.equal(csv.length,2);
      assert.ok(csv[1].includes(ref));
    }else{
      const book=new ExcelJS.Workbook();
      await book.xlsx.readFile(file);
      const sheet=book.getWorksheet('Bookings');
      assert.equal(sheet.rowCount,2);
      assert.equal(sheet.getCell('A2').value,ref);
      assert.equal(sheet.getCell('M2').value,order.total/100);
      assert.equal(sheet.getCell('N2').value,0);
    }
    await download.delete();
  }
  assert.equal((await api(ctx,'/api/bookings/export',{method:'POST',headers:{origin:base},data:{filters:{},format:'invalid'}})).status(),400);
  console.log('Payments and reports passed. Rejected excess, lost reply, safe retry, guest settlement, fees, ticket identity, CSV and Excel.');
  await followupCheck(page,qa,ref);
}

export async function followupCheck(page,qa,ref){
  const main=page.getByRole('main');
  const go=async path=>{const res=await page.goto(path,{waitUntil:'networkidle'});assert.equal(res.headers()['x-z2-qa'],'1')};
  const button=name=>main.getByRole('button',{name,exact:true});
  const status=async(fn,path)=>{
    const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(path));
    await fn();assert.equal((await result).status(),200);
  };
  await go('/settings');
  await page.getByRole('button',{name:'Cape Town · Online bookings',exact:true}).click();
  const form=page.getByRole('form',{name:'Cape Town'});
  const enabled=form.getByRole('checkbox',{name:'Online bookings'});
  assert.equal(await enabled.isChecked(),true);
  await enabled.uncheck();
  await status(()=>form.getByRole('button',{name:'Save changes'}).click(),'/api/settings');
  await go('/book?venue=cape-town');
  await main.getByText(/Online bookings are closed/).waitFor();
  await go('/settings');
  await page.getByRole('button',{name:'Cape Town · Online bookings',exact:true}).click();assert.equal(await enabled.isChecked(),false);
  await enabled.check();
  await status(()=>form.getByRole('button',{name:'Save changes'}).click(),'/api/settings');
  await go('/book?venue=cape-town');await main.getByRole('button',{name:'Next month'}).waitFor();
  await go('/communications?q='+ref+'&topic=payment-received');
  await status(()=>button('Process queue').click(),'/api/communications');
  const filed=qa.prepare(`SELECT r.amount,r.fee,d.state FROM message_deliveries d JOIN outbox q ON q.id=d.outbox_id
    JOIN receipts r ON r.booking_id=q.booking_id AND r.id=json_extract(q.payload,'$.receipt')
    WHERE d.ref=? AND d.topic='payment-received' ORDER BY d.processed DESC,d.outbox_id DESC`).all(ref);
  assert.ok(filed.some(r=>r.fee===0)&&filed.some(r=>r.fee>0));
  assert.ok(filed.every(r=>r.state==='delivered'));
  const open=main.getByRole('link',{name:'Open',exact:true});
  await open.first().click();await main.getByRole('article').waitFor();
  for(const [index,receipt] of filed.entries()){
    await go('/communications?mine=1&q='+ref+'&topic=payment-received');
    assert.equal(await open.count(),filed.length);
    await open.nth(index).click();
    const article=main.getByRole('article');
    await article.waitFor();
    if(receipt.fee>0){
      for(const [label,value] of [['Applied to booking',receipt.amount],['Transaction fee',receipt.fee],['Total paid',receipt.amount+receipt.fee]])
        await article.getByText(label+': R'+(value/100).toFixed(2),{exact:true}).waitFor();
    }else assert.doesNotMatch(await article.innerText(),/Transaction fee:|Total paid:|Applied to booking:/);
  }
  const other=qa.prepare(`SELECT b.ref FROM bookings b JOIN guest_orders o ON o.booking_id=b.id
    WHERE b.imported=0 AND b.status='confirmed' AND b.archived=0 AND o.actor='owner'
    AND NOT EXISTS(SELECT 1 FROM message_deliveries d WHERE d.ref=b.ref AND d.topic='pre-show')
    ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(other,'A second eligible booking is required.');
  await go('/communications');
  await main.getByRole('link',{name:'Notification settings',exact:true}).click();
  await main.getByRole('button',{name:'Guest notifications',exact:true}).click();
  const activate=main.getByRole('button',{name:'Pre-show reminders',pressed:false,exact:true});
  if(await activate.isVisible())await status(()=>activate.click(),'/api/communications');
  await main.getByRole('button',{name:'Pre-show reminders',pressed:true,exact:true}).waitFor();
  // Drive the real dispatcher with a fixture clock. No external transport or browser bypass.
  execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',`
    import {db} from './lib/db.ts';import {dispatch} from './lib/communications.ts';
    import {reminderDue} from './lib/guest-copy.ts';
    if(process.env.Z2_QA!=='1')throw Error('QA required');
    const {date,venue}=db().prepare('SELECT date,venue FROM shows JOIN bookings b ON b.show_id=shows.id WHERE b.ref=?').get(process.argv[1]);
    const due=reminderDue(date,venue);dispatch(due);dispatch(due);
  `,other.ref],{stdio:'pipe'});
  await go('/communications?mine=1&q='+other.ref+'&topic=pre-show');
  assert.equal(await main.getByRole('link',{name:'Open',exact:true}).count(),1);
  await main.getByRole('link',{name:'Open',exact:true}).click();
  await main.getByRole('link',{name:/YES - ATTENDING/}).click();
  await status(()=>button('CONFIRM RESPONSE').click(),'/api/book');
  await main.getByText(/Your response has been saved/).waitFor();
  await go('/communications?q='+other.ref+'&topic=pre-show');
  await main.getByText(/Filed · confirmed/).waitFor();
  assert.equal(qa.prepare("SELECT count(*) n FROM message_deliveries WHERE ref=? AND topic='pre-show'").get(other.ref).n,1);
  console.log('Settings and communications passed. Reopened sales, guest receipts, scheduled reminder, confirmed attendance and staff readback.');
}
