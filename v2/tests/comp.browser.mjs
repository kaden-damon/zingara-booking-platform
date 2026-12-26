import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

export async function compCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const now=new Date();
  let choice;
  for(let month=0;month<6&&!choice;month++){
    const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+month,1)).toISOString().slice(0,7);
    const response=await api(page.context(),'/api/calendar?month='+date);
    assert.equal(response.status(),200);
    const {performances}=await response.json();
    choice=performances.find(p=>!p.buyout&&p.status==='active'&&p.date>now.toISOString().slice(0,10)&&
      p.sections.some(s=>s.zone==='golden-circle'&&s.capacity-s.guests>=4));
  }
  assert.ok(choice,'A future QA performance with four open Golden Circle seats is required');
  const opened=await page.goto('/complimentary?show='+choice.id);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const submit=async button=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/complimentary')&&r.request().method()==='POST');
    await button.click();
    const response=await pending;
    assert.equal(response.status(),200);
    return response;
  };
  await main.getByRole('heading',{name:'Complimentary bookings'}).waitFor();
  assert.equal(await main.getByText('Sign in again to manage bookings').count(),0,'Requires fresh sign-in');
  assert.equal(await main.getByText('This performance is unavailable for new bookings.').count(),0,'Not eligible');
  await main.locator('select[name=category]').selectOption('media');
  await main.locator('select[name=zone]').selectOption('golden-circle');
  await main.getByLabel('Guests',{exact:true}).fill('3');
  await main.getByLabel('First name').fill('Fictional');
  await main.getByLabel('Last name').fill('Media');
  await main.getByLabel('Email').fill('media@example.invalid');
  await main.getByRole('checkbox').check();
  const created=await submit(main.getByRole('button',{name:'Create complimentary booking'}));
  const {ref}=await created.json();
  const card=main.getByRole('article').filter({hasText:ref});
  await card.getByText(/Media · Golden Circle · 3 guests/).waitFor();
  const guest=card.getByRole('spinbutton');
  if(await guest.count()){
    await guest.fill('4');
    await submit(card.getByRole('button',{name:'Update guests'}));
    await card.getByText(/Media · Golden Circle · 4 guests/).waitFor();
  }
  await page.reload();
  const download=page.waitForEvent('download');
  const response=await submit(card.getByRole('button',{name:'Tickets',exact:true}));
  assert.equal(response.headers()['content-type'],'application/zip');
  const file=await download;
  assert.equal(await file.failure(),null);
  await file.delete();
  await card.getByRole('button',{name:'Cancel booking'}).click();
  await submit(card.getByRole('button',{name:'Confirm cancellation'}));
  await card.getByText('cancelled',{exact:true}).waitFor();
  await page.reload();
  await card.getByText('cancelled',{exact:true}).waitFor();
  assert.equal(await card.getByRole('button').count(),0);
  return {created:true,downloaded:true,cancelled:true};
}
