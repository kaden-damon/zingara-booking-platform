import assert from 'node:assert/strict';

export async function setFamilyRate(page,venue,rate){
  assert.equal(process.env.Z2_QA,'1');
  const cities={'cape-town':'Cape Town',johannesburg:'Johannesburg'};
  assert.ok(Object.hasOwn(cities,venue)&&Number.isFinite(rate)&&rate>=0);
  const result=await page.goto('/settings#family-rate',{waitUntil:'networkidle'});
  assert.equal(result.headers()['x-z2-qa'],'1');
  await page.getByRole('button',{name:cities[venue]+' · Friends & Family',exact:true}).click();
  const panel=page.getByRole('group',{name:'Friends & Family · '+cities[venue],exact:true});
  const enabled=panel.getByLabel('Enabled'),amount=panel.getByLabel('Rate per person (R)');
  await enabled.setChecked(rate>0);
  if(rate>0)await amount.fill(rate.toFixed(2));
  const done=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST');
  await panel.getByRole('button',{name:'Save rate'}).click();
  const response=await done;
  assert.equal(response.status(),200);
  assert.equal((await response.json()).ratePerPerson,rate);
  await panel.getByText('Changes saved.').waitFor();
  await page.reload({waitUntil:'networkidle'});
  await page.getByRole('button',{name:cities[venue]+' · Friends & Family',exact:true}).click();
  assert.equal(await enabled.isChecked(),rate>0);
  assert.equal(await amount.isEnabled(),rate>0);
  assert.equal(await amount.inputValue(),rate?String(rate):'');
}
