import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {text} from 'node:stream/consumers';

// Give each run a new native receipt, including when the suite runs on a
// previously exercised QA copy. Never reuse another case's transaction.
async function purchase(page){
  const response=await page.goto('/book?location=cape-town');
  assert.equal(response.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const click=name=>main.getByRole('button',{name,exact:true}).click();
  await click('Next month');
  await main.locator('[data-date="2027-01-07"]').click();
  await main.locator('[data-show-id="196"]').click();
  await click('Add guest');
  await main.getByRole('button',{name:/Golden Circle/}).click();
  await click('Continue');
  await main.getByLabel('First name').fill('Fictional');
  await main.getByLabel('Last name').fill('Statement');
  await main.getByLabel('Email address').fill('statement-'+randomUUID().slice(0,8)+'@example.invalid');
  await main.getByLabel('Mobile number').fill('+27 82 123 4567');
  await main.getByRole('checkbox').check();
  await click('Review booking');
  await main.getByRole('heading',{name:'Review and pay'}).waitFor();
  await main.getByRole('checkbox').check();
  const pending=page.waitForResponse(r=>r.url().endsWith('/api/book')&&r.request().method()==='POST'&&
    r.request().postDataJSON().action==='place');
  await main.getByRole('button',{name:/^Pay /}).click();
  const res=await pending;
  assert.equal(res.status(),200);
  const {ref,payment,fee}=await res.json();
  await main.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  assert.deepEqual([payment,fee],[165000,1000]);
  return {ref,payment,fee};
}

export async function reconciliationCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const {ref,payment,fee}=await purchase(page);
  const path='/payments/reconciliation?venue=cape-town';
  const opened=await page.goto(path);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const pendingDownload=page.waitForEvent('download');
  await main.getByRole('link',{name:'Download fictional CSV'}).click();
  const file=await pendingDownload;
  const [header,...lines]=(await text(await file.createReadStream())).split(/\r?\n/);
  await file.delete();
  const fresh=lines.filter(line=>line.split(',')[5]===ref);
  assert.equal(fresh.length,1);
  const original=fresh[0].split(',');
  const unmatched=lines.find(line=>line.includes('QA-UNMATCHED'));
  assert.ok(unmatched);
  assert.deepEqual(original.slice(1,5),['Funds Received','1660.00','0.00','1660.00']);
  const csv=[header,fresh[0],unmatched.replace('QA-UNMATCHED','QA-'+randomUUID())].join('\r\n');
  const submit=async name=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/payments/reconciliation')&&r.request().method()==='POST');
    await main.getByRole('button',{name,exact:true}).click();
    const res=await pending;
    assert.equal(res.status(),200);
    return res.json();
  };
  const loaded=id=>page.waitForURL(url=>url.pathname==='/payments/reconciliation'&&url.searchParams.get('id')===String(id));
  const upload=async(data=csv)=>{
    await main.getByLabel('Source file').setInputFiles({
      name:'fictional.csv',mimeType:'text/csv',buffer:Buffer.from(data),
    });
    await main.getByRole('checkbox').check();
    const result=await submit('Review file');
    await loaded(result.id);
    return result;
  };
  const item=main.getByRole('row').filter({hasText:ref});
  const tile=label=>main.locator('span').filter({hasText:new RegExp('^'+label+'$')}).locator('..').locator('strong');
  const totals=async count=>{
    assert.equal(await tile('Matched').innerText(),count+' / 2');
    for(const [name,value] of [['Matched booking value',payment],['Transaction fees',fee]]){
      assert.equal(Number((await tile(name).innerText()).replace(/\D/g,'')),count*value);
    }
  };
  const {id,replay}=await upload();
  assert.equal(replay,false);
  await item.getByText('Matched',{exact:true}).waitFor();
  await totals(1);
  const row=main.getByRole('row').filter({hasText:'ZNG-QATEST'}).first();
  await row.getByRole('button').click();
  const note='Fictional statement review '+randomUUID().slice(0,8);
  await main.getByLabel('Review note').fill(note);
  const result=await submit('Save finding');
  assert.equal(result.id,id);
  await main.getByText(note,{exact:true}).waitFor();
  await page.reload();
  await row.getByRole('button').click();
  await main.getByText(note,{exact:true}).waitFor();
  const originalNote='Original gross and fee checked '+randomUUID().slice(0,8);
  await item.getByRole('button').click();
  await main.getByRole('combobox',{name:'Finding',exact:true}).selectOption('reviewed');
  await main.getByLabel('Review note').fill(originalNote);
  assert.equal((await submit('Save finding')).id,id);
  await main.getByText(originalNote,{exact:true}).waitFor();
  const retry=await upload();
  assert.equal(retry.id,id);
  assert.equal(retry.replay,true);
  await main.getByText('This file was already imported.',{exact:true}).waitFor();
  const source=async(type,gross,label)=>{
    const data=[original[0],type,gross,'0.00',gross,...original.slice(5)].join(',');
    const imported=await upload(header+'\r\n'+data);
    assert.equal(imported.replay,false);
    await item.getByText(label,{exact:true}).waitFor();
    return imported.id;
  };
  const inspect=async(label,related)=>{
    await main.getByLabel('Import history').selectOption(String(id));
    await main.getByRole('button',{name:'Open file'}).click();
    await loaded(id);
    await item.getByText(label,{exact:true}).waitFor();
    await totals(0);
    await row.getByRole('button').click();
    await main.getByText(note,{exact:true}).waitFor();
    await main.getByLabel('Result',{exact:true}).selectOption({label});
    await row.waitFor({state:'detached'});
    assert.equal(await main.locator('tbody tr').count(),1);
    await item.getByRole('button').click();
    await main.getByText(/^At import · Matched/).waitFor();
    await main.getByText(originalNote,{exact:true}).waitFor();
    await main.getByRole('link',{name:'Open related file'}).click();
    await loaded(related);
  };
  const reversed=await source('Funds Received (Reversal)','-1660.00','Provider reversal');
  await inspect('Review reversal',reversed);
  const conflict=await source('Funds Received','1660.01','Conflicting source');
  await inspect('Conflicting source',conflict);
  await page.reload();
  await item.getByText('Conflicting source',{exact:true}).waitFor();
  return {imported:true,reviewed:true,deduplicated:true,reversal:true,conflict:true,originalPreserved:true};
}
