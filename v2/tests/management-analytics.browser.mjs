import assert from 'node:assert/strict';

export async function managementAnalyticsCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const opened=await page.goto('/reports');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const select=name=>main.getByRole('combobox',{name,exact:true});
  const generate=main.getByRole('button',{name:'Generate Report'});
  const heading=main.getByRole('heading',{name:'Booking activity',exact:true});
  const sources=main.getByRole('table',{name:'Booking sources'});
  const view=page.viewportSize();
  try{
    await main.getByRole('link',{name:'Management Analytics',exact:true}).click();
    await heading.waitFor();
    await sources.waitFor();
    assert.equal(await sources.locator('tbody tr').count(),4);
    const sale=qa.prepare(`SELECT b.show_id,s.venue FROM bookings b JOIN shows s ON s.id=b.show_id
      WHERE b.source='admin' AND b.imported=0 AND b.payment IN ('deposit_paid','fully_paid') ORDER BY b.id DESC LIMIT 1`).get();
    assert.ok(sale);
    await select('Venue').selectOption(sale.venue);
    await select('Performance').selectOption(String(sale.show_id));
    await select('Booking source').selectOption('staff');
    assert.equal(await heading.count(),0);
    await generate.click();
    await heading.waitFor();
    const count=()=>main.locator('dt').filter({hasText:/^Bookings$/}).locator('+ dd').innerText();
    assert.ok(Number(await count())>=1);
    await main.getByLabel('Booking from',{exact:true}).fill('2098-01-01');
    await generate.click();
    await heading.waitFor();
    assert.equal(await count(),'0');
    await page.setViewportSize({width:375,height:812});
    await page.reload();
    await sources.waitFor();
    assert.equal(await count(),'0');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await main.getByRole('link',{name:'Open performance forecast'}).click();
    await main.getByRole('heading',{name:'Management Forecast'}).waitFor();
    assert.equal(await select('Performance').inputValue(),String(sale.show_id));
    assert.equal(await select('Booking source').inputValue(),'staff');
  }finally{if(view)await page.setViewportSize(view)}
  console.log('Management activity, payment period, source, venue and performance drill-down passed');
}
