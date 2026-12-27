import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {api} from './qa-browser.mjs';

export async function forecastCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const route='/api/reports/forecast';
  const read=async params=>{
    const response=await api(page.context(),route+'?'+params);
    assert.equal(response.status(),200);
    assert.match(response.headers()['cache-control'],/no-store/);
    return response.json();
  };
  const all=await read('scope=all');
  const first=all.rows.find(r=>r.guests>0);
  assert.ok(first,'Requires a saved booking on an eligible performance.');
  const opened=await page.goto('/reports');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const select=name=>main.getByRole('combobox',{name,exact:true});
  const table=main.getByRole('table',{name:'Management Forecast'});
  const width=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Management forecast',exact:true}).click();
  await main.getByRole('heading',{name:'Management Forecast',exact:true}).waitFor();
  await width();
  assert.equal(await select('Show scope').inputValue(),'future');
  await select('Show scope').selectOption('all');
  await main.getByRole('status').filter({hasText:'Generate the report'}).waitFor();
  assert.equal(await button('Download Excel').count(),0);
  await select('Venue').selectOption(first.venue);
  await select('Performance').selectOption(first.id);
  for(const label of ['Performance from','Performance to'])await main.getByLabel(label,{exact:true}).fill(first.date);
  const weekday=new Date(first.date+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',timeZone:'Africa/Johannesburg'});
  await button(weekday).click();
  await button('Generate Report').click();
  await page.waitForURL(url=>url.pathname==='/reports/forecast'&&url.searchParams.get('performanceId')===first.id);
  const scoped=await read(new URL(page.url()).searchParams);
  assert.deepEqual(scoped.rows,[first]);
  const row=table.locator('tbody tr');
  await row.waitFor();
  assert.equal(await row.count(),1);
  assert.equal(await row.locator('td').nth(2).innerText(),String(first.guests));
  await page.reload();
  await row.waitFor();
  assert.equal(await button(weekday).getAttribute('aria-pressed'),'true');
  assert.equal(await select('Venue').inputValue(),first.venue);
  const previous=page.viewportSize();
  try{
    await page.setViewportSize({width:390,height:844});
    await width();
    const response=page.waitForResponse(r=>r.url().endsWith(route)&&r.request().method()==='POST');
    const pending=page.waitForEvent('download',{timeout:30000});
    await button('Download Excel').click();
    assert.equal((await response).status(),200);
    const file=await pending;
    try{
      assert.equal(file.suggestedFilename(),'Zingara_Management_Forecast_'+first.date+'_to_'+first.date+'.xlsx');
      const book=new ExcelJS.Workbook();
      await book.xlsx.read(await file.createReadStream());
      assert.deepEqual(book.worksheets.map(sheet=>sheet.name),['MANAGEMENT FORECAST']);
      const sheet=book.worksheets[0];
      assert.equal(sheet.rowCount,5);
      assert.equal(sheet.columnCount,14);
      const cells=sheet.getRow(5);
      assert.equal(cells.getCell(1).value.toISOString().slice(0,10),first.date);
      assert.deepEqual(Array.from({length:12},(_,i)=>cells.getCell(i+2).value),
        [first.venue==='cape-town'?'CPT':'JHB',first.guests,first.zoneGuests.gc,first.zoneGuests.mr,
          first.zoneGuests.pb,first.zoneGuests.rb,first.occupancy/100,first.amountPaid,first.confirmed,
          first.depositPaid,first.fullyPaid,first.complimentary]);
      assert.equal(cells.getCell(14).value??'',first.attention);
    }finally{await file.delete()}
    await button('Report filters').click();
    await select('Show scope').selectOption('future');
    await main.getByLabel('Performance from',{exact:true}).fill('2000-01-01');
    await main.getByLabel('Performance to',{exact:true}).fill('2000-01-01');
    await button('Generate Report').click();
    await main.getByText('No matching performances.',{exact:true}).waitFor();
    assert.equal((await api(page.context(),route+'?venue=all&venue=cape-town')).status(),400);
    assert.equal((await api(page.context(),route+'?view=all')).status(),400);
    return {shows:all.rows.length,filtered:1,columns:14,weekday:true,mobile:true,empty:true};
  }finally{if(previous)await page.setViewportSize(previous)}
}
