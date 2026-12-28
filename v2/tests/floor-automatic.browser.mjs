import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from './qa-browser.mjs';

export async function floorAutomaticCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const root=new URL(page.url()).origin;
  assert.equal(root,'http://localhost:4270');
  const get=async path=>{
    const response=await api(page.context(),path);
    assert.equal(response.status(),200);
    return response.json();
  };
  const {performances}=await get('/api/calendar?month=2098-10');
  const fixture=performances.find(p=>p.status==='inactive'&&!p.buyout&&p.guests===0&&p.date==='2098-10-16');
  assert.ok(fixture,'Run calendarCheck first to create the inactive fictional show');
  // Calendar explicitly sets the first performance to full-only. Verify that
  // rejection and use a separate, ordinary show for automatic seating.
  await page.goto('/complimentary?show='+fixture.id);
  await page.getByText('This show is unavailable for new bookings.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Create complimentary booking'}).count(),0);
  await page.goto('/calendar?month=2098-10');
  const heading=page.getByRole('button',{name:'Add show'});
  await heading.click();
  const create=page.getByRole('dialog',{name:'Add show'});
  await create.getByRole('combobox',{name:'Show venue',exact:true}).selectOption(fixture.venue);
  await create.getByLabel('Show date').fill('2098-10-17');
  const time=Array.from({length:60},(_,i)=>'18:'+String(i).padStart(2,'0'))
    .find(t=>!performances.some(s=>s.date==='2098-10-17'&&s.time===t));
  assert.ok(time);
  await create.getByLabel('Local time').fill(time);
  await create.getByRole('button',{name:'Review changes'}).click();
  const pending=page.waitForResponse(r=>r.url().endsWith('/api/calendar')&&r.request().method()==='POST');
  await create.getByRole('button',{name:'Save show'}).click();
  assert.equal((await pending).status(),200);
  await page.waitForURL(u=>u.pathname==='/calendar'&&u.searchParams.has('show'));
  const show=Number(new URL(page.url()).searchParams.get('show'));
  assert.ok(show>0&&show!==fixture.id);
  const endpoint='/api/floor/automatic';
  const read=()=>get(endpoint+'?show='+show);
  const before=await read();
  assert.equal(before.state,'disabled');
  const side=page.locator('aside');
  const button=name=>side.getByRole('button',{name,exact:true});
  const open=async()=>{
    const opened=await page.goto('/floor?show='+show);
    assert.equal(opened.headers()['x-z2-qa'],'1');
    await side.getByRole('button',{name:/^Tables \d/}).click();
    await button('Automatic placement').click();
    await side.getByText(/verified tables available/).waitFor();
  };
  const submit=async(name,path=endpoint)=>{
    const pending=page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST');
    await (path===endpoint?button(name):page.getByRole('button',{name,exact:true})).click();
    const response=await pending;
    assert.equal(response.status(),200);
    return response.json();
  };
  const configure=async enabled=>{
    await side.locator('summary').filter({hasText:/defaults/}).click();
    await side.getByRole('combobox',{name:'Venue automation',exact:true}).selectOption(enabled?'yes':'no');
    await side.getByLabel('Reason for venue change').fill('Isolated assignment verification');
    return submit('Save venue defaults');
  };
  const restore=async (action,fields={})=>{
    const {version}=await read();
    const response=await api(page.context(),endpoint,{method:'POST',headers:{origin:root},
      data:{action,show,version,key:randomUUID(),reason:'Restore isolated QA settings',...fields}});
    assert.equal(response.status(),200);
  };
  try{
    await open();
    if(!before.global)assert.ok((await configure(true)).global);
    assert.ok((await submit('Enable for this show')).active);
    await side.getByLabel('Show limit (%)').fill('75');
    assert.equal((await submit('Save limit')).threshold,75);
    assert.equal((await submit('Pause placement')).state,'manual_paused');
    await page.goto('/complimentary?show='+show);
    const main=page.getByRole('main');
    await main.getByRole('button',{name:'New booking',exact:true}).click();
    await main.getByLabel('Category').selectOption('media');
    await main.getByLabel('Section').selectOption('golden-circle');
    await main.getByLabel('Guests',{exact:true}).fill('3');
    await main.getByLabel('First name').fill('Fictional');
    await main.getByLabel('Last name').fill('Seating');
    await main.getByLabel('Email').fill('seating@example.invalid');
    await main.getByRole('checkbox').check();
    const {ref}=await submit('Create complimentary booking','/api/complimentary');
    const claim=async()=>(await get('/api/floor?show='+show)).parties.find(p=>p.ref===ref);
    assert.equal((await claim()).eligible,true);
    await open();
    await side.getByLabel('Reason for override').fill('Isolated Box Office seating verification');
    const resumed=await submit('Resume placement');
    assert.equal(resumed.job.total,1);
    assert.equal(resumed.override,true);
    await button('Refresh status').click();
    await side.getByText('Queue · completed',{exact:true}).waitFor();
    assert.equal((await read()).job.assigned,1);
    const party=await claim();
    assert.equal(party.claims.length,1);
    await page.goto('/complimentary?show='+show);
    const card=main.getByRole('article').filter({hasText:ref});
    await card.getByRole('button',{name:'Cancel booking'}).click();
    await submit('Confirm cancellation','/api/complimentary');
    assert.equal(await claim(),undefined);
    await open();
    assert.equal((await submit('Disable for this show')).state,'disabled');
    if(!before.global)assert.equal((await configure(false)).global,false);
    return {show,paused:true,assigned:true,released:true,restored:true};
  }finally{
    if((await read()).state!=='disabled')await restore('disable');
    if((await read()).global!==before.global)await restore('venue',before.defaults);
  }
}
