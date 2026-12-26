import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from './qa-browser.mjs';

export async function reconciliationCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const path='/payments/reconciliation?venue=cape-town';
  const opened=await page.goto(path);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const source=await api(page.context(),'/api/payments/reconciliation?sample=1&venue=cape-town');
  assert.equal(source.status(),200);
  const csv=(await source.text()).replace('QA-UNMATCHED','QA-'+randomUUID());
  const main=page.getByRole('main');
  const submit=async name=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/payments/reconciliation')&&r.request().method()==='POST');
    await main.getByRole('button',{name,exact:true}).click();
    const res=await pending;
    assert.equal(res.status(),200);
    return res.json();
  };
  const upload=async()=>{
    await main.getByLabel('Source file').setInputFiles({
      name:'fictional.csv',mimeType:'text/csv',buffer:Buffer.from(csv),
    });
    await main.getByRole('checkbox').check();
    return submit('Review file');
  };
  const {id,replay}=await upload();
  assert.equal(replay,false);
  await page.waitForURL(url=>url.pathname==='/payments/reconciliation'&&url.searchParams.get('id')===String(id));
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
  const retry=await upload();
  assert.equal(retry.id,id);
  assert.equal(retry.replay,true);
  return {imported:true,reviewed:true,deduplicated:true};
}
