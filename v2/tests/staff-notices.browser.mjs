import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

export async function dailyCopiesCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(String(qa.prepare('PRAGMA database_list').get()?.file).endsWith('/.state/qa.sqlite'));
  const main=page.getByRole('main');
  const panel=page.getByRole('dialog',{name:'Daily preferences'});
  const load=async()=>{
    const result=await page.goto('/communications/daily',{waitUntil:'networkidle'});
    assert.equal(result.headers()['x-z2-qa'],'1');
    await main.getByRole('button',{name:'Daily preferences'}).click();
    await panel.getByRole('heading',{name:'Management copies'}).waitFor();
    assert.equal(await panel.getByRole('checkbox',{name:'File daily in staff inboxes'}).isChecked(),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  };
  await load();
  const options=['Standard','Corporate'].map(name=>name+' booking review copies');
  const checkbox=name=>panel.getByRole('checkbox',{name,exact:true});
  const personal='Receive my daily booking review',before=await checkbox(personal).isChecked();
  const read=()=>Promise.all(options.map(label=>checkbox(label).isChecked()));
  const initial=await read();
  for(const index of [0,1,0,1]){
    const previous=await read(),expected=[...previous];
    const label=options[index],path='/api/communications/daily';
    expected[index]=!previous[index];
    await checkbox(label).setChecked(expected[index]);
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST'),
      panel.getByRole('button',{name:'Save '+label,exact:true}).click()]);
    assert.equal(response.status(),200);
    const stale=await api(page.context(),path,{method:'POST',headers:{origin:'http://localhost:4270'},data:response.request().postDataJSON()});
    assert.equal(stale.status(),409);
    await load();
    assert.deepEqual(await read(),expected);
    assert.equal(await checkbox(personal).isChecked(),before);
  }
  assert.deepEqual(await read(),initial);
  console.log('Daily Standard and Corporate management copies saved, reopened, rejected stale writes and restored independently.');
}

export async function routingCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const main=page.getByRole('main');
  const load=async()=>{
    const response=await page.goto('/communications/staff',{waitUntil:'networkidle'});
    assert.equal(response.headers()['x-z2-qa'],'1');
    await main.getByRole('heading',{name:'Enquiry notifications'}).waitFor();
  };
  await load();
  const summary=main.getByRole('button',{name:'New Waitlist Enquiry · Cape Town',exact:true});
  const row=main.getByRole('dialog',{name:'New Waitlist Enquiry · Cape Town'});
  const first=row.getByRole('combobox').first();
  async function save(button,status=200){
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/communications/staff')&&r.request().method()==='POST'),button.click()]);
    assert.equal(response.status(),status);
  }
  await summary.click();
  assert.equal(await first.inputValue(),'');
  await first.selectOption('cc');
  const button=row.getByRole('button',{name:'Save recipients'});
  await save(button,400);
  await row.locator('select').first().selectOption('to');
  await save(button);
  await load();await summary.click();
  assert.equal(await first.inputValue(),'to');
  await first.selectOption('');
  await save(button);
  await load();await summary.click();
  assert.equal(await first.inputValue(),'');
  await page.keyboard.press('Escape');
  const personal=main.getByRole('switch',{name:'New Waitlist Enquiry'});
  const initial=await personal.getAttribute('aria-checked');
  await save(personal);
  await load();assert.notEqual(await personal.getAttribute('aria-checked'),initial);
  await save(personal);await load();
  assert.equal(await personal.getAttribute('aria-checked'),initial);
  console.log('Waitlist routing, CC-only refusal, primary recipient, clear, opt-in and restoration passed');
}

// Use the guest journey's own submission. No extra sales, contact or invoice.
export async function withCorporateNotice(page,qa,journey){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(String(qa.prepare('PRAGMA database_list').get()?.file).endsWith('/.state/qa.sqlite'));
  const main=page.getByRole('main');
  const topic='corporate-staff',venue='johannesburg',channel='/api/communications';
  const post=async(path,data)=>{
    const result=await api(page.context(),path,{method:'POST',headers:{origin:'http://localhost:4270'},data});
    assert.equal(result.status(),200);
  };
  const click=async(button,path)=>{
    const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST'),button.click()]);
    assert.equal(result.status(),200);
  };
  const opened=await page.goto('/communications');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const setting=()=>qa.prepare('SELECT enabled,revision FROM message_rules WHERE topic=?').get(topic);
  const route=()=>qa.prepare('SELECT revision,recipients FROM staff_notice_routes WHERE venue=? AND topic=? ORDER BY revision DESC LIMIT 1').get(venue,topic);
  assert.ok(!setting()?.enabled);
  await page.goto('/communications/staff');
  const current=route();
  assert.deepEqual(JSON.parse(current?.recipients??'[]'),[]);
  const next=(current?.revision??0)+1;
  const revision=(setting()?.revision??0)+1;
  try{
    const summary=main.getByRole('button',{name:'New Corporate Enquiries · Joburg',exact:true});
    await summary.click();
    const row=main.getByRole('dialog',{name:'New Corporate Enquiries · Joburg'});
    await row.getByRole('combobox',{name:'Owner',exact:true}).selectOption('to');
    await click(row.getByRole('button',{name:'Save recipients'}),channel+'/staff');
    assert.equal(route()?.revision,next);
    await page.goto('/communications');
    await main.getByRole('link',{name:'Notification settings',exact:true}).click();
    await main.getByRole('button',{name:'Staff notifications',exact:true}).click();
    await click(main.getByRole('button',{name:'Corporate enquiry staff notifications',pressed:false,exact:true}),channel);
    assert.equal(setting().revision,revision);
    await journey(async (ref,alternative)=>{
      await post(channel,{action:'dispatch'});
      const saved=qa.prepare('SELECT d.body,n.copy FROM message_deliveries d JOIN staff_notice_copies n ON n.delivery=d.outbox_id WHERE d.topic=? AND d.ref=? AND n.actor=?').get(topic,ref,'owner');
      assert.equal(saved?.copy,'to');
      const body=JSON.parse(saved.body);
      assert.equal(body.subject,'New Johannesburg Corporate enquiry · '+ref);
      assert.match(body.message,/Dietary requirements: Vegan: 3/);
      assert.ok(body.message.includes('Alternative: '+alternative));
      assert.match(body.message,/Occasion: Autumn awards/);
      assert.match(body.message,/Bar tab: R500 pp/);
      await page.goto('/communications/staff');
      await main.getByText('New Joburg Corporate enquiry · '+ref,{exact:true}).waitFor();
      const notice=main.getByRole('link',{name:'Open Corporate enquiry',exact:true}).and(main.locator('a[href*="'+ref+'"]'));
      await notice.click();
      await main.getByText(ref,{exact:true}).waitFor();
      await page.goto('/communications?mine=1&topic=corporate-staff&q='+ref);
      await main.getByText('No messages found.',{exact:true}).waitFor();
    });
  }finally{
    if(setting()?.revision===revision)await post(channel,{action:'configure',revision,enabled:false,topic});
    if(route()?.revision===next)await post(channel+'/staff',{action:'route',topic,venue,revision:next,recipients:[]});
  }
}
