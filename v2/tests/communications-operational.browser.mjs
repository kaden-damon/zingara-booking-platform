import assert from 'node:assert/strict';

export async function operationalNoticesCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const main=page.getByRole('main');
  const section=main.getByRole('region',{name:'Cape Town',exact:true});
  const recipients='Invoice Request Reminders · Cape Town';
  const route=main.getByRole('dialog',{name:recipients,exact:true});
  const schedule=()=>main.getByRole('button',{name:'Cape Town · Notice schedules'}).click();
  const delivery=section.getByRole('checkbox',{name:'Invoice Request Reminders'});
  const days=section.getByLabel('Follow up after (days)');
  const load=async()=>{
    const response=await page.goto('/communications/operations',{waitUntil:'networkidle'});
    assert.equal(response.headers()['x-z2-qa'],'1');
    assert.equal(response.status(),200);
    await main.getByRole('heading',{name:'Operational notices',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  };
  const save=async(container,name,code=200)=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/communications/staff')&&r.request().method()==='POST'),
      container.getByRole(name==='New Bookings'?'switch':'button',{name,exact:true}).click()]);
    assert.equal(response.status(),code);
    await load();
    if(container===section&&code===200||container===route)await schedule();
  };
  await load();await schedule();
  assert.equal(await delivery.isChecked(),false);
  await delivery.check();
  await save(section,'Save invoice schedule',400);
  await main.getByRole('button',{name:recipients,exact:true}).click();
  const primary=route.getByRole('combobox').first();
  assert.equal(await primary.inputValue(),'');
  await primary.selectOption('to');
  await save(route,'Save recipients');
  await delivery.check();
  await save(section,'Save invoice schedule');
  assert.equal(await delivery.isChecked(),true);
  await delivery.uncheck();
  await save(section,'Save invoice schedule');
  await page.keyboard.press('Escape');
  await main.getByRole('button',{name:recipients,exact:true}).click();
  await primary.selectOption('');
  await save(route,'Save recipients');
  const attendance=section.getByRole('checkbox',{name:'Attendance Confirmations'});
  const yes=section.getByRole('checkbox',{name:'YES',exact:true}),no=section.getByRole('checkbox',{name:'NO',exact:true});
  assert.equal(await attendance.isChecked(),false);
  assert.equal(await yes.isChecked(),true);
  assert.equal(await no.isChecked(),true);
  await yes.uncheck();
  await save(section,'Save attendance settings');
  assert.equal(await yes.isChecked(),false);
  assert.equal(await no.isChecked(),true);
  await yes.check();
  await save(section,'Save attendance settings');
  assert.equal(await yes.isChecked(),true);
  const prior=await days.inputValue();
  const next=prior==='89'?'90':'89';
  await days.fill(next);
  await save(section,'Save Corporate schedule');
  assert.equal(await days.inputValue(),next);
  await days.fill(prior);
  await save(section,'Save Corporate schedule');
  assert.equal(await days.inputValue(),prior);
  await page.keyboard.press('Escape');
  const feed=main.getByRole('region',{name:'Activity'});
  const preferences=feed.getByRole('button',{name:'My notification preferences',exact:true});
  await preferences.click();
  const newBookings=feed.getByRole('switch',{name:'New Bookings'});
  const original=await newBookings.getAttribute('aria-checked');
  await save(feed,'New Bookings');
  await preferences.click();
  assert.notEqual(await newBookings.getAttribute('aria-checked'),original);
  await save(feed,'New Bookings');
  await preferences.click();
  assert.equal(await newBookings.getAttribute('aria-checked'),original);
  const viewport=page.viewportSize();
  try{
    await page.setViewportSize({width:390,height:844});
    await load();await schedule();
    assert.equal(await delivery.isChecked(),false);
    await page.keyboard.press('Escape');
  }finally{if(viewport)await page.setViewportSize(viewport)}
  console.log('Operational notices, primary recipient gate, independent attendance switches, invoice and prospective Corporate schedules, restore and mobile verified.');
}
