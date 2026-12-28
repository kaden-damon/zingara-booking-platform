import assert from 'node:assert/strict';

export async function openingCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const go=async path=>{
    const result=await page.goto(path,{waitUntil:'networkidle'});
    assert.equal(result.headers()['x-z2-qa'],'1');
  };
  const form=page.getByRole('form',{name:'Cape Town'});
  const input=form.getByLabel('Open from (SAST)');
  async function save(value){
    await input.fill(value);
    const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/settings'));
    await form.getByRole('button',{name:'Save changes'}).click();
    assert.equal((await saved).status(),200);
  }
  await go('/settings');
  await page.getByRole('button',{name:'Cape Town · Online bookings',exact:true}).click();
  const before=await input.inputValue();
  assert.equal(await form.getByRole('checkbox',{name:'Online bookings'}).isChecked(),true);
  const opening=Math.ceil((Date.now()+12000)/60000)*60000;
  const sast=new Date(opening+7200000).toISOString().slice(0,16);
  const updates=[];
  function watch(r){
    if(new URL(r.url()).pathname==='/book'&&r.headers().rsc==='1')updates.push(Date.now());
  }
  try{
    await save(sast);
    await go('/book?venue=cape-town');
    const clock=page.getByRole('timer');
    const dates=page.getByRole('button',{name:'Next month'});
    await clock.getByText('Bookings Open In').waitFor();
    const first=await clock.innerText();
    assert.equal(await dates.count(),0);
    page.on('request',watch);
    await page.waitForTimeout(1350);
    assert.notEqual(await clock.innerText(),first);
    await page.getByRole('button',{name:'Johannesburg',exact:true}).click();
    await dates.waitFor();
    assert.equal(await clock.count(),0);
    await page.getByRole('button',{name:'Cape Town',exact:true}).click();
    await clock.waitFor();
    await dates.waitFor({timeout:75000});
    await page.waitForLoadState('networkidle');
    assert.equal(await clock.count(),0);
    assert.equal(updates.length,1);
    assert.ok(updates[0]>=opening);
  } finally {
    page.off('request',watch);
    await go('/settings');
    await page.getByRole('button',{name:'Cape Town · Online bookings',exact:true}).click();
    await save(before);
    await go('/settings');
    await page.getByRole('button',{name:'Cape Town · Online bookings',exact:true}).click();
    assert.equal(await input.inputValue(),before);
  }
  console.log('Scheduled sales passed. SAST, ticking, venue switch, one expiry refresh, open dates and original settings restored.');
}
