import assert from 'node:assert/strict';
const venuesForTest={'cape-town':'Cape Town',johannesburg:'Johannesburg'};

export async function phraseCheck(page,qa){
  const order=qa.prepare(`SELECT b.ref,b.show_id,s.venue FROM bookings b JOIN shows s ON s.id=b.show_id
    WHERE b.status='confirmed' AND b.archived=0 AND b.source='online' AND b.imported=0
    AND s.date>date('now') ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(order);
  const result=await page.goto('/settings#experience');
  assert.equal(result.headers()['x-z2-qa'],'1');
  const label='Secret Password · '+venuesForTest[order.venue];
  const panel=page.locator('details').filter({has:page.locator('summary').filter({hasText:label})});
  async function open(){
    if(!await panel.evaluate(el=>el.open))await panel.locator('summary').click();
  }
  async function apply(name){
    const response=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST');
    await panel.getByRole('button',{name,exact:true}).click();
    assert.equal((await response).status(),200);
    await page.reload();
    await open();
  }
  await open();
  await panel.getByLabel('Show on tickets').check();
  await apply('Save preferences');
  await panel.getByLabel('Phrase',{exact:true}).fill('Fictional silver curtain');
  await panel.getByLabel('Applies to').selectOption('show');
  await panel.locator('select[name=showId]').selectOption(String(order.show_id));
  await apply('Create schedule');
  await page.goto('/book?ref='+order.ref);
  const phrase=page.getByText('Fictional silver curtain',{exact:true});
  await phrase.waitFor();
  await page.goto('/settings#experience');await open();await apply('Disable');
  await panel.getByRole('button',{name:'Reactivate'}).waitFor();
  await page.goto('/book?ref='+order.ref);
  await page.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  assert.equal(await phrase.count(),0);
  await page.goto('/settings#experience');await open();await apply('Reactivate');
  await panel.getByLabel('Show on tickets').uncheck();
  await apply('Save preferences');
  assert.equal(await panel.getByLabel('Show on tickets').isChecked(),false);
  await page.goto('/enquiries/secret');
  assert.equal(await page.getByRole('switch',{name:'The Secret Guest List'}).getAttribute('aria-checked'),'false');
  console.log('Theatrical phrase, guest readback, disable, reactivate, venue off and default-off Secret Guest List passed');
}
