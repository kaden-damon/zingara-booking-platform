import assert from 'node:assert/strict';

export async function routingCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const main=page.getByRole('main');
  const load=async()=>{
    const response=await page.goto('/communications/staff',{waitUntil:'networkidle'});
    assert.equal(response.headers()['x-z2-qa'],'1');
    await main.getByRole('heading',{name:'Waitlist notifications'}).waitFor();
  };
  await load();
  const summary=main.locator('summary').filter({hasText:'New Waitlist Enquiry · Cape Town'});
  const row=main.locator('details').filter({has:page.locator('summary').filter({hasText:'New Waitlist Enquiry · Cape Town'})});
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
  const personal=main.getByRole('switch',{name:'New Waitlist Enquiry'});
  const initial=await personal.getAttribute('aria-checked');
  await save(personal);
  await load();assert.notEqual(await personal.getAttribute('aria-checked'),initial);
  await save(personal);await load();
  assert.equal(await personal.getAttribute('aria-checked'),initial);
  console.log('Waitlist routing, CC-only refusal, primary recipient, clear, opt-in and restoration passed');
}
