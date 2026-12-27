import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {api} from './qa-browser.mjs';

export async function ticketSalesCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const route='/api/reports/tickets';
  const read=async params=>{
    const response=await api(page.context(),route+'?'+params);
    assert.equal(response.status(),200);
    assert.match(response.headers()['cache-control'],/no-store/);
    return (await response.json()).report;
  };
  const all=await read('pageSize=100');
  const first=all.rows.find(b=>b.ticketEntitlements>0&&b.amountPaid>0);
  assert.ok(first,'Requires an isolated checkout in the last 30 days.');
  const opened=await page.goto('/reports');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  assert.equal(opened.status(),200);
  const main=page.getByRole('main');
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Ticket sales',exact:true}).click();
  await main.getByRole('heading',{name:'Ticket Sales',exact:true}).waitFor();
  const button=name=>main.getByRole('button',{name,exact:true});
  const select=name=>main.getByRole('combobox',{name,exact:true});
  const table=main.getByRole('table',{name:'Booking detail',exact:true});
  const checkWidth=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await checkWidth();
  await button('Yesterday').click();
  await main.getByRole('status').filter({hasText:'Generate the report'}).waitFor();
  assert.equal(await button('Download Excel').count(),0);
  await button('Last 30 Days').click();
  await select('Venue').selectOption(first.venue);
  await select('Performance').selectOption(first.showId);
  await select('Booking type').selectOption(first.bookingType);
  await select('Payment status').selectOption(first.paymentStatus==='fully_paid'?'paid':'partially-paid');
  await button('Generate Report').click();
  await page.waitForURL(url=>url.pathname==='/reports/tickets'&&url.searchParams.get('performanceId')===first.showId);
  await table.getByText(first.bookingReference,{exact:true}).waitFor();
  const scoped=await read(new URL(page.url()).searchParams);
  assert.equal(scoped.venues.length,1);
  assert.ok(scoped.rows.every(row=>row.showId===first.showId&&row.venue===first.venue&&row.paymentStatus===first.paymentStatus));
  assert.equal(await table.locator('tbody tr').count(),scoped.rows.length);
  await page.reload();
  await table.getByText(first.bookingReference,{exact:true}).waitFor();
  assert.equal(await select('Venue').inputValue(),first.venue);
  assert.equal(await select('Performance').inputValue(),first.showId);
  await checkWidth();
  const response=page.waitForResponse(r=>r.url().endsWith(route)&&r.request().method()==='POST');
  const pending=page.waitForEvent('download',{timeout:30000});
  await button('Download Excel').click();
  assert.equal((await response).status(),200);
  const file=await pending;
  const venue=first.venue==='cape-town'?'CPT':'JHB';
  assert.equal(file.suggestedFilename(),'Zingara_Ticket_Sales_'+venue+'_'+scoped.filters.from+'_to_'+scoped.filters.to+'.xlsx');
  const book=new ExcelJS.Workbook();
  await book.xlsx.read(await file.createReadStream());
  assert.deepEqual(book.worksheets.map(sheet=>sheet.name),['SUMMARY','DAILY BREAKDOWN','VENUE COMPARISON','BOOKING DETAIL']);
  const totals=book.getWorksheet('SUMMARY');
  assert.equal(totals.getCell('B5').value,scoped.summary.ticketsSold);
  assert.equal(totals.getCell('B6').value,scoped.summary.bookings);
  assert.equal(totals.getCell('B8').value,scoped.summary.amountPaid);
  assert.equal(book.getWorksheet('DAILY BREAKDOWN').rowCount,4+scoped.daily.length);
  assert.equal(book.getWorksheet('VENUE COMPARISON').rowCount,5);
  const details=book.getWorksheet('BOOKING DETAIL');
  assert.equal(details.rowCount,4+scoped.summary.bookings);
  for(const [i,row] of scoped.rows.entries()){
    const cells=details.getRow(5+i);
    assert.deepEqual([1,3,8,9,10,11,12].map(n=>cells.getCell(n).value),
      [row.saleDate,row.bookingReference,row.ticketEntitlements,row.bookingValue,row.amountPaid,row.outstanding,row.performanceDate]);
  }
  await file.delete();
  await main.getByLabel('From',{exact:true}).fill('2000-01-01');
  await main.getByLabel('To',{exact:true}).fill('2000-01-01');
  await button('Generate Report').click();
  await main.getByText('No matching bookings.',{exact:true}).waitFor();
  assert.equal((await api(page.context(),route+'?venue=all&venue=cape-town')).status(),400);
  return {ticketSales:true,bookings:scoped.summary.bookings,tickets:scoped.summary.ticketsSold,workbook:true};
}
