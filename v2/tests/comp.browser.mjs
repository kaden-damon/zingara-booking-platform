import assert from 'node:assert/strict';
import {floorContractCheck} from './floor-contract.browser.mjs';
import {api} from './qa-browser.mjs';

export async function compCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const now=new Date();
  let choice;
  for(let month=0;month<6&&!choice;month++){
    const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+month,1)).toISOString().slice(0,7);
    const response=await api(page.context(),'/api/calendar?month='+date);
    assert.equal(response.status(),200);
    const {performances}=await response.json();
    choice=performances.find(p=>!p.buyout&&p.status==='active'&&p.date>now.toISOString().slice(0,10)&&
      !p.date.endsWith('-12-31')&&p.sections.some(s=>s.zone==='golden-circle'&&s.capacity-s.guests>=4)&&
      p.sections.some(s=>s.zone==='middle-ring'&&s.capacity-s.guests>=3)&&
      qa.prepare(`SELECT count(DISTINCT zone) n FROM tables WHERE show_id=? AND zone IN ('golden-circle','middle-ring')
        AND physical=1 AND status='available' AND parent_id IS NULL AND configured=1 AND booking_id IS NULL AND capacity>=2`).get(p.id).n===2);
  }
  assert.ok(choice,'A future QA show with four open Golden Circle seats is required');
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
  const add=()=>main.getByRole('button',{name:'New booking',exact:true}).click();
  await add();
  assert.equal(await main.getByText('This show is unavailable for new bookings.').count(),0,'Not eligible');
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
  await add();
  await main.locator('select[name=category]').selectOption('media');
  await main.locator('select[name=zone]').selectOption('golden-circle');
  await main.getByLabel('Guests',{exact:true}).fill('3');
  await main.getByRole('button',{name:'Split by section'}).click();
  const create=main.locator('form').filter({hasText:'Create complimentary booking'});
  await create.getByLabel('Section 2').selectOption('middle-ring');
  await create.getByLabel('Category 2').selectOption('tradex');
  await create.getByLabel('Guests 2').fill('3');
  await create.getByLabel('First name').fill('Fictional');
  await create.getByLabel('Last name').fill('Sections');
  await create.getByLabel('Email').fill('comp-split@example.invalid');
  await create.getByRole('checkbox').check();
  const split=await (await submit(create.getByRole('button',{name:'Create complimentary booking'}))).json();
  const group=main.getByRole('article').filter({hasText:split.ref});
  await group.getByText('Golden Circle: 2 Media / Middle Ring: 3 Tradex',{exact:true}).waitFor();
  const state=()=>qa.prepare(`SELECT b.status,b.guests,b.total,b.balance,b.paid,
    (SELECT count(*) FROM tables t WHERE t.booking_id=b.id) assigned,
    (SELECT count(*) FROM receipts r WHERE r.booking_id=b.id) receipts,
    (SELECT count(*) FROM tickets t WHERE t.booking_id=b.id AND t.status='valid') live,
    (SELECT count(*) FROM tickets t WHERE t.booking_id=b.id AND t.status='cancelled') retired
    FROM bookings b WHERE b.ref=? AND b.source='admin' AND b.payment='comp_vip'`).get(split.ref);
  assert.deepEqual({...state()},{status:'confirmed',guests:5,total:0,balance:0,paid:0,assigned:0,receipts:0,live:5,retired:0});
  await group.getByText('Edit allocation',{exact:true}).click();
  await group.getByLabel('Guests 2').fill('2');
  await submit(group.getByRole('button',{name:'Update allocation'}));
  const summary='Golden Circle: 2 Media / Middle Ring: 2 Tradex';
  await group.getByText(summary,{exact:true}).waitFor();
  const passes=page.waitForEvent('download');
  await submit(group.getByRole('button',{name:'Tickets',exact:true}));
  const issued=await passes;
  assert.equal(await issued.failure(),null);
  await issued.delete();
  await floorContractCheck(page,choice.id,split.ref,true,true);
  assert.equal(state().assigned,2);
  await group.getByText(/Release the table/).waitFor();
  await group.getByRole('button',{name:'Cancel booking'}).click();
  await submit(group.getByRole('button',{name:'Confirm cancellation'}));
  await group.getByText('cancelled',{exact:true}).waitFor();
  await page.reload();
  await group.getByText(summary,{exact:true}).waitFor();
  assert.deepEqual({...state()},{status:'cancelled',guests:4,total:0,balance:0,paid:0,assigned:0,receipts:0,live:0,retired:5});
  await page.goto('/bookings?selected='+split.ref);
  await page.getByRole('dialog',{name:'Booking details'}).getByText(summary,{exact:true}).waitFor();
  console.log('All-COMP allocation, amendment, ticket ZIP, two-zone Floor assignment, release and retained history passed.');
  return {created:true,downloaded:true,cancelled:true,split:true};
}
