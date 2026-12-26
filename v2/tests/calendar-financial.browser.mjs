import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {api} from './qa-browser.mjs';

export async function financialCheck(page){
  const read=async query=>{
    const response=await api(page.context(),'/api/reports/financial?'+query);
    assert.equal(response.status(),200);
    assert.match(response.headers()['cache-control'],/no-store/);
    return response.json();
  };
  const {report,filters}=await read('');
  const first=report.receipts.find(r=>r.method==='Isolated checkout');
  assert.ok(first,'QA requires a native checkout in the current month');
  assert.equal(report.reconciliation.warning,false);
  const url=new URL('/reports/financial',page.url());
  assert.equal(url.hostname,'localhost');
  const opened=await page.goto(url.href);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  await page.getByRole('heading',{name:'Box Office financials',exact:true}).waitFor();
  await page.getByRole('combobox',{name:'Venue',exact:true}).selectOption(first.location);
  await page.getByRole('combobox',{name:'Performance',exact:true}).selectOption(first.showId);
  await page.getByRole('searchbox',{name:'Reference or name',exact:true}).fill(first.bookingReference);
  await page.getByRole('button',{name:'Apply',exact:true}).click();
  await page.waitForURL(u=>u.pathname==='/reports/financial'&&u.searchParams.get('search')===first.bookingReference);
  const scoped=await read(new URL(page.url()).searchParams.toString());
  assert.equal(scoped.report.successfulPayments.rows.every(r=>r.bookingReference===first.bookingReference),true);
  const table=page.getByRole('table',{name:'Successful payments',exact:true});
  await table.getByText(first.bookingReference,{exact:true}).first().waitFor();
  const rows=scoped.report.successfulPayments.rows;
  assert.equal(await table.locator('tbody tr').count(),rows.length);
  await page.reload();
  await table.getByText(first.bookingReference,{exact:true}).first().waitFor();
  const result=page.waitForResponse(r=>r.url().endsWith('/api/reports/financial')&&r.request().method()==='POST');
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Successful payments (XLSX)',exact:true}).click();
  assert.equal((await result).status(),200);
  const file=await pending;
  assert.equal(file.suggestedFilename(),'Zingara_Successful_Payments_'+filters.from+'_to_'+filters.to+'.xlsx');
  const book=new ExcelJS.Workbook();
  await book.xlsx.read(await file.createReadStream());
  const sheet=book.getWorksheet('SUCCESSFUL PAYMENTS');
  assert.equal(sheet.rowCount,6+rows.length);
  assert.match(String(sheet.getCell('A5').value),/Imported receipts/);
  for(const [i,row] of rows.entries()){
    assert.equal(sheet.getCell(i+7,3).value,first.bookingReference);
    assert.equal(sheet.getCell(i+7,8).value,row.bookingFee);
    assert.equal(sheet.getCell(i+7,10).value,row.amountPaid);
  }
  await page.getByRole('searchbox',{name:'Reference or name',exact:true}).fill('Z2-No-Matching-Fixture');
  await page.getByRole('button',{name:'Apply',exact:true}).click();
  await page.getByText('No matching payments.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Successful payments (XLSX)',exact:true}).count(),0);
  return {payments:rows.length,workbook:true,empty:true};
}
