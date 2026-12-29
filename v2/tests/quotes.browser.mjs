import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from './qa-browser.mjs';

export async function quoteCheck(page,qa,recorded=false){
  assert.equal(process.env.Z2_QA,'1');
  const source=qa.prepare("SELECT ref FROM guest_orders WHERE actor='owner' AND json_extract(summary,'$.kind')='corporate' ORDER BY rowid DESC LIMIT 1").get();
  assert.ok(source,'Requires the Corporate enquiry journey');
  const {ref}=source;
  const totals=()=>qa.prepare('SELECT count(*) bookings,sum(total) total,sum(paid) paid,(SELECT count(*) FROM tickets) tickets,(SELECT count(*) FROM receipts) receipts FROM bookings').get();
  const before=totals();
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const link=name=>main.getByRole('link',{name,exact:true});
  const field=name=>main.getByLabel(name,{exact:true});
  const post=(action,version)=>api(page.context(),'/api/quotes',{method:'POST',headers:{origin:'http://localhost:4270'},data:{action,version,ref,request:randomUUID()}});
  const operate=async(name,expect)=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/quotes')&&r.request().method()==='POST');
    await button(name).click();
    const response=await pending;
    assert.equal(response.status(),200,name);
    await main.getByText(expect,{exact:true}).first().waitFor({timeout:10000});
  };
  const staff='/quotes?ref='+ref;
  await page.goto('/enquiries?q='+ref);
  await main.getByText(ref,{exact:true}).click();
  await link('Open quotation').click();
  const resume=qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='quote_actions'").get()&&
    qa.prepare("SELECT 1 FROM quote_actions WHERE action='draft' AND ref=? AND version=2").get(ref);
  const pdf=(version,view='guest')=>api(page.context(),'/api/quotes?'+new URLSearchParams({ref,version:String(version),view}));
  if(!resume){
  await field('Billing address').fill('14 Fictional Lane');
  await main.getByRole('combobox',{name:'VAT treatment',exact:true}).selectOption('inclusive');
  await field('Description 1').fill('Fictional event package');
  await field('Quantity 1').fill('21');
  await field('Unit price 1').fill('1150');
  await field('VAT % 1').fill('15');
  await field('Customer notes').fill('Fictional preview only');
  await button('Add line').click();
  await button('Remove line 2').click();
  await operate('Save draft','Version 1 · draft');
  assert.equal((await pdf(1)).status(),404);
  if(recorded){
    await main.locator('summary').filter({hasText:'Record Acceptance'}).click();
    await field('Accepted by').fill('Fictional contact');
    await field('Acceptance evidence').fill('Fictional signed correspondence');
    await operate('Record Acceptance','Version 1 · accepted');
    await page.reload();
    await main.getByText('Fictional signed correspondence',{exact:true}).waitFor();
    assert.equal((await pdf(1)).status(),404);
    assert.equal((await pdf(1,'staff')).status(),200);
    assert.equal(qa.prepare('SELECT count(*) n FROM quote_notifications WHERE ref=?').get(ref).n,0);
    await operate('Request invoice','Invoice requested');
    assert.deepEqual(totals(),before);
    return {recorded:true,private:true,issued:false,requested:true};
  }
  await operate('Share in My bookings','Version 1 · issued');
  await main.getByText('Revise quotation',{exact:true}).click();
  await field('Unit price 1').fill('1265');
  await operate('Save draft','Version 2 · draft');
  }
  await main.getByText('Version 2 · draft',{exact:true}).waitFor();
  assert.equal((await post('accept',1)).status(),404);
  assert.equal((await pdf(1)).status(),404);
  assert.equal((await pdf(1,'staff')).status(),200);
  await operate('Share in My bookings','Version 2 · issued');
  assert.equal((await post('accept',1)).status(),409);
  await page.goto('/book/quotation?ref='+ref+'&version=1');
  await main.getByRole('heading',{name:'Quotation unavailable'}).waitFor();
  await page.goto('/book?mine=1');
  await main.getByRole('link',{name:/Quotation ZQ-/}).filter({hasText:ref}).click();
  await main.getByText('Version 2 · issued').waitFor();
  await main.getByText('Fictional event package',{exact:true}).waitFor();
  const document=await pdf(2);
  assert.equal(document.status(),200);
  assert.equal((await document.body()).subarray(0,5).toString(),'%PDF-');
  assert.match(document.headers()['cache-control'],/no-store/);
  const file=page.waitForEvent('download');
  await link('DOWNLOAD QUOTATION PDF').click();
  const downloaded=await file;
  assert.match(downloaded.suggestedFilename(),/^ZQ-\d+-v2\.pdf$/);
  await downloaded.delete();
  await operate('ACCEPT QUOTATION','Version 2 · accepted');
  assert.equal((await post('accept',2)).status(),200);
  const snapshot=qa.prepare('SELECT snapshot FROM quote_versions WHERE ref=? AND version=2').get(ref);
  const {subtotalCents,taxCents,totalCents}=JSON.parse(snapshot.snapshot);
  assert.deepEqual([subtotalCents,taxCents,totalCents],[2310000,346500,2656500]);
  assert.equal(qa.prepare('SELECT count(*) n FROM quote_notifications WHERE ref=?').get(ref).n,1);
  await page.goto(staff);
  await main.getByRole('button',{name:/^Sales notifications/}).click();
  const notices=page.getByRole('dialog',{name:/^Sales notifications/});
  const notice=notices.locator('article').filter({has:page.getByRole('link',{name:'Open '+ref,exact:true})});
  await notice.getByText('Zingara | Quotation Accepted',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await notices.waitFor({state:'hidden'});
  await operate('Request invoice','Invoice requested');
  await page.reload();
  await main.getByText('Invoice requested',{exact:true}).waitFor();
  assert.equal(await main.getByText('Revise quotation').count(),0);
  assert.equal((await post('request-invoice',2)).status(),409);
  assert.deepEqual(totals(),before);
  return {revised:true,staleRefused:true,pdf:true,acceptance:true,singleNotice:true,request:true};
}

export async function quoteRestart(page,qa){
  const {ref,version}=qa.prepare("SELECT ref,version FROM quote_actions WHERE action='accept' AND staff_name IS NULL LIMIT 1").get();
  const main=page.getByRole('main');
  await page.goto('/book/quotation?ref='+ref+'&version='+version);
  await main.getByText('Version '+version+' · accepted').waitFor();
  assert.equal(await main.getByRole('button',{name:'ACCEPT QUOTATION'}).count(),0);
  await page.goto('/quotes?ref='+ref);
  await main.getByText('Invoice requested',{exact:true}).waitFor();
  assert.equal(qa.prepare('SELECT count(*) n FROM quote_notifications WHERE ref=?').get(ref).n,1);
  console.log('Restart retained the accepted quotation, one notice and invoice request');
}
