import assert from 'node:assert/strict';
export async function auditCheck(page){
  const response=await page.goto('/audit');
  assert.equal(response.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  await main.getByRole('heading',{name:'Audit Trail'}).waitFor();
  await main.getByRole('link',{name:'Older activity'}).click();
  await main.getByRole('link',{name:'Latest activity'}).waitFor();
  await main.getByLabel('Search activity').fill('booking.cancel');
  await main.getByRole('button',{name:'Apply'}).click();
  await page.waitForURL(url=>url.searchParams.get('q')==='booking.cancel');
  await main.getByRole('table',{name:'Audit events'}).locator('button[aria-haspopup="dialog"]').first().click();
  await main.getByText('booking.cancel',{exact:true}).first().waitFor();
  await main.getByText(/Refundable .*Forfeited /).first().waitFor();
  await page.goto('/audit?category=auth');
  const alert=main.getByRole('button',{name:'Acknowledge'}).first();
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST');
  await alert.click();assert.equal((await saved).status(),200);
  await page.reload();await main.getByText(/Acknowledged by owner/).first().waitFor();
  console.log('Restricted audit history, filtered financial effects and acknowledged alert passed');
}
