import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {api} from './qa-browser.mjs';

export async function calendarCheck(page){
  const call=async query=>{
    const response=await api(page.context(),'/api/calendar?'+query);
    assert.equal(response.status(),200);
    return response.json();
  };
  await page.goto('/');
  const home=page.getByRole('main');
  const panels=home.locator('section[aria-label]').filter({has:page.locator('summary').filter({hasText:'Booking value'})});
  await panels.first().waitFor();
  assert.ok(await panels.count());
  const first=panels.first();
  await first.locator('summary').click();
  const value=await first.locator('summary .money').innerText();
  const outstanding=await first.locator('p').filter({hasText:/^Outstanding/}).locator('.money').innerText();
  assert.ok(value.length && outstanding.length);
  await first.getByRole('link',{name:'Show calendar'}).click();
  const card=home.getByRole('region',{name:'Selected show'});
  assert.equal(await card.locator('p').filter({hasText:/^Booking value/}).locator('.money').innerText(),value);
  assert.equal(await card.locator('p').filter({hasText:/^Outstanding/}).locator('.money').innerText(),outstanding);
  const current=await call('');
  const date=new Date(current.month+'-01T00:00:00Z');
  let available;
  for(let n=0;n<6 && !available;n++){
    const month=date.toISOString().slice(0,7);
    const data=n?await call('month='+month):current;
    const show=data.performances.find(p=>!p.buyout && p.status==='active' &&
      Date.parse(p.date+'T'+p.time+':00+02:00')>Date.now() && p.sections.some(z=>z.open));
    if(show)available=show;
    date.setUTCMonth(date.getUTCMonth()+1);
  }
  assert.ok(available,'QA fixture requires a future active show');
  const target=new URL('/calendar?show='+available.id,page.url());
  assert.equal(target.hostname,'localhost');
  const opened=await page.goto(target.href);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const selected=page.getByRole('region',{name:'Selected show'});
  const close=selected.getByRole('button',{name:/^Close public sales for /}).first();
  const zone=(await close.getAttribute('aria-label')).replace('Close public sales for ','');
  const reopen=selected.getByRole('button',{name:'Reopen public sales for '+zone,exact:true});
  const submit=async button=>{
    await button.click();
    await selected.getByLabel('Reason (optional)').fill('Isolated calendar verification');
    const reply=page.waitForResponse(r=>r.url().endsWith('/api/calendar')&&r.request().method()==='POST');
    await selected.getByRole('button',{name:'Confirm change'}).click();
    const result=await reply;
    assert.equal(result.status(),200);
    return result.request().postDataJSON();
  };
  const before=await call('show='+available.id);
  const change=await submit(close);
  await reopen.waitFor();
  try{
    await page.reload();
    await reopen.waitFor();
    const after=await call('show='+available.id);
    assert.equal(after.selected.sections.find(s=>s.zone===change.zone).open,false);
    assert.equal(after.offers.some(s=>s.zone===change.zone && s.open),false);
    assert.deepEqual(after.global,before.global);
    assert.deepEqual(after.selected.financial,before.selected.financial);
  }finally{
    await submit(reopen);
    await selected.getByRole('button',{name:'Close public sales for '+zone,exact:true}).waitFor();
  }
  const restored=await call('show='+available.id);
  assert.deepEqual(restored.selected.sections,before.selected.sections);
  await page.getByRole('combobox',{name:'Venue',exact:true}).selectOption(available.venue);
  await page.getByRole('button',{name:'Apply',exact:true}).click();
  await page.waitForURL(u=>u.pathname==='/calendar'&&u.searchParams.get('venue')===available.venue);
  await page.getByRole('link',{name:'Next month'}).click();
  await page.waitForURL(u=>u.pathname==='/calendar'&&u.searchParams.get('month')!==before.month);
  const month='2098-10',dateIso=month+'-16';
  const planned=await call('month='+month);
  const time=Array.from({length:60},(_,i)=>'18:'+String(i).padStart(2,'0'))
    .find(t=>!planned.performances.some(s=>s.date===dateIso&&s.time===t));
  assert.ok(time);
  const edit=async title=>{
    const heading=page.getByRole('button',{name:title,exact:true});
    await heading.click();
    return page.getByRole('dialog',{name:title});
  };
  const save=async panel=>{
    await panel.getByRole('button',{name:'Review changes'}).click();
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/calendar')&&r.request().method()==='POST');
    const reloaded=page.waitForEvent('framenavigated',frame=>frame===page.mainFrame());
    await panel.getByRole('button',{name:'Save show'}).click();
    const response=await pending;
    assert.equal(response.status(),200);
    await reloaded;
    await page.waitForURL(u=>u.pathname==='/calendar'&&u.searchParams.has('show'));
    await selected.waitFor();
    const show=Number(new URL(page.url()).searchParams.get('show'));
    assert.ok(Number.isSafeInteger(show)&&show>0);
    const {selected:saved}=await call('show='+show);
    assert.equal(saved.date,dateIso);
    assert.equal(saved.time,time);
    assert.equal(saved.id,show);
    return {show,revision:saved.revision};
  };
  const create=await edit('Add show');
  await create.getByRole('combobox',{name:'Show venue',exact:true}).selectOption(available.venue);
  await create.getByLabel('Show date').fill(dateIso);
  await create.getByLabel('Local time').fill(time);
  const added=await save(create);
  await selected.getByText(/inactive · Public bookings closed/).waitFor();
  const prices=await edit('Prices and payment policy');
  await prices.getByRole('combobox',{name:'Pricing',exact:true}).selectOption('yes');
  await prices.getByLabel('Golden Circle (R)').fill('1717.95');
  await prices.getByRole('combobox',{name:'Payment policy',exact:true}).selectOption('full-payment-only');
  const pricingSaved=await save(prices);
  assert.ok(pricingSaved.revision>added.revision);
  await page.waitForLoadState('domcontentloaded');
  const latest=await call('show='+added.show);
  assert.equal(latest.configuration.prices.zonePrices['golden-circle'],1717.95);
  assert.equal(latest.configuration.prices.paymentPolicy,'full-payment-only');
  assert.equal(latest.selected.status,'inactive');
  const floor=await api(page.context(),'/api/floor?show='+added.show);
  assert.equal(floor.status(),200);
  assert.equal((await floor.json()).units.length,74);
  await page.goto('/calendar?show='+added.show);
  const viewed=await edit('Prices and payment policy');
  assert.equal(await viewed.getByRole('combobox',{name:'Payment policy',exact:true}).inputValue(),'full-payment-only');
  assert.equal(await viewed.getByLabel('Golden Circle (R)').inputValue(),'1717.95');
  await page.keyboard.press('Escape');
  const exportResponse=page.waitForResponse(r=>r.url().endsWith('/api/calendar/table-plan')&&r.request().method()==='POST');
  const pendingFile=page.waitForEvent('download');
  await selected.getByRole('button',{name:'Table plan (XLSX)',exact:true}).click();
  assert.equal((await exportResponse).status(),200);
  const file=await pendingFile;
  assert.match(file.suggestedFilename(),/^Zingara_Table_Plan_.*_2098-10-16\.xlsx$/);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.read(await file.createReadStream());
  assert.equal(workbook.getWorksheet('Table Plan').columnCount,29);
  assert.ok(workbook.getWorksheet('Notes'));
  return {show:available.id,month:before.month,closed:true,restored:true,created:added.show,terms:true,tablePlan:true};
}

// Only create and update fictional dates in the disposable QA calendar.
export async function calendarParity(page,qa,screen=async()=>{}){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(String(qa.prepare('PRAGMA database_list').get()?.file).endsWith('/.state/qa.sqlite'));
  const previous=page.viewportSize(),month='2097-05',venue='cape-town';
  const path='/calendar?month='+month+'&venue='+venue;
  const time=Array.from({length:60},(_,i)=>'17:'+String(i).padStart(2,'0'))
    .find(t=>!qa.prepare('SELECT 1 FROM shows WHERE venue=? AND date LIKE ? AND time=?').get(venue,month+'-%',t));
  assert.ok(time);
  const go=async path=>{
    const response=await page.goto(path,{waitUntil:'networkidle'});
    assert.equal(response.headers()['x-z2-qa'],'1');
  };
  const button=name=>page.getByRole('button',{name,exact:true});
  const dialog=name=>page.getByRole('dialog',{name,exact:true});
  const submit=async(label,action)=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/calendar')&&
      r.request().postDataJSON().action===action),button(label).click()]);
    const data=await response.json();
    assert.equal(response.status(),200,data.error);
    return data;
  };
  const rows=()=>qa.prepare(`SELECT id,status,date,(SELECT count(*) FROM tables t WHERE t.show_id=s.id) seats
    FROM shows s WHERE venue=? AND date LIKE ? AND time=? ORDER BY date`).all(venue,month+'-%',time);
  try{
    await go(path);
    await button('Add show').click();
    const newShow=dialog('Add show');
    await button('Recurring shows').click();
    await newShow.locator('select[name=venue]').selectOption(venue);
    await newShow.getByLabel('From',{exact:true}).fill(month+'-09');
    await newShow.getByLabel('Until',{exact:true}).fill(month+'-11');
    await newShow.getByLabel('Local time').fill(time);
    await newShow.locator('input[name=days][value="1"]').check();
    await newShow.getByLabel('Show title').fill('Fictional schedule');
    await screen('calendar-series');
    const schedule=await submit('Review schedule','review-series');
    assert.equal(schedule.candidates.length,3);
    assert.equal(rows().length,0);
    await button('Create missing shows').waitFor();
    const saved=await submit('Create missing shows','create-series');
    await page.waitForURL(url=>url.searchParams.get('show')===String(saved.show));
    assert.equal(saved.count,3);
    assert.deepEqual(rows().map(r=>[r.status,r.seats]),Array(3).fill(['inactive',74]));
    await page.setViewportSize({width:820,height:1060});
    await button('Schedule and status').click();
    const panel=dialog('Schedule and status');
    await panel.locator('select[name=status]').selectOption('venue_closure');
    assert.ok(qa.prepare('SELECT 1 FROM show_edit_locks WHERE show=?').get(saved.show));
    await button('Review changes').click();
    await screen('calendar-closure');
    const reloaded=page.waitForEvent('framenavigated',frame=>frame===page.mainFrame());
    await submit('Save show','schedule');
    await reloaded;
    assert.equal(rows()[0].status,'venue_closure');
    assert.equal(qa.prepare('SELECT 1 FROM show_edit_locks WHERE show=?').get(saved.show),undefined);
    await page.setViewportSize({width:390,height:844});
    await go(path);
    await button('Public sales').click();
    const sales=dialog('Public sales');
    const boxes=sales.locator('label').filter({hasText:time}).getByRole('checkbox');
    assert.equal(await boxes.count(),3);
    assert.equal(await boxes.nth(0).isDisabled(),true);
    await boxes.nth(1).check();
    await boxes.nth(2).check();
    await button('Open selected').click();
    await screen('calendar-bulk');
    const updated=await submit('Confirm changes','open');
    assert.equal(updated.results.filter(r=>r.status==='active').length,2);
    await sales.getByText(/2 updated/).waitFor();
    assert.deepEqual(rows().map(r=>r.status),['venue_closure','active','active']);
    const read=await api(page.context(),'/api'+path);
    assert.equal(read.status(),200);
    const {performances}=await read.json();
    assert.deepEqual(performances.filter(s=>s.time===time).map(s=>s.status),rows().map(r=>r.status));
    await button('Refresh month').click();
    await sales.waitFor({state:'hidden'});
    const active=rows()[1];
    await go('/calendar?show='+active.id);
    await button('New booking').click();
    const launch=dialog('New booking');
    const href=await launch.getByRole('link',{name:'Standard',exact:true}).getAttribute('href');
    assert.equal(new URL(href,page.url()).searchParams.get('slot'),active.id+'_'+venue+'_'+active.date+'_'+time.replace(':',''));
    await launch.getByRole('link',{name:'Standard',exact:true}).click();
    await page.getByRole('heading',{name:'New Standard booking'}).waitFor();
    assert.equal(await page.getByRole('combobox',{name:'Show',exact:true}).inputValue(),String(active.id));
    await go(href+'0');
    await page.getByText(/The show changed/).waitFor();
    return {created:saved.count,protected:1,opened:2,context:true};
  }finally{if(previous)await page.setViewportSize(previous)}
}
