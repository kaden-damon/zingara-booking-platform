import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

export async function manifestCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const row=qa.prepare(`SELECT b.id,b.show_id,b.ref,b.guests,b.balance FROM bookings b JOIN guest_orders o ON o.booking_id=b.id
    WHERE b.status='checked_in' AND b.archived=0 AND b.imported=0 AND o.actor='owner' AND b.balance>0 AND b.guests=2
      AND (SELECT count(*) FROM admissions a WHERE a.booking_id=b.id AND a.show_id=b.show_id)=b.guests
    ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(row,'Check in the two ticket holders before verifying the manifest.');
  const {id,ref,show_id:show,balance}=row;
  const evidence=()=>qa.prepare(`SELECT b.status,b.paid,b.balance,(SELECT count(*) FROM admissions a WHERE a.booking_id=b.id) n
    FROM bookings b WHERE b.id=?`).get(id);
  const before=evidence();
  const prior=page.viewportSize();
  const main=page.getByRole('main');
  const arrivals='/arrivals?show='+show;
  const list=main.getByRole('region',{name:'Manifest bookings'});
  const first=await page.goto(arrivals,{waitUntil:'networkidle'});
  assert.equal(first.headers()['x-z2-qa'],'1');
  await main.getByRole('link',{name:'Daily manifest'}).click();
  await main.getByRole('heading',{name:'Daily manifest'}).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).search,'?show='+show);
  const search=main.getByRole('searchbox',{name:'Find booking'});
  async function exportView(kind){
    const request=page.waitForResponse(r=>r.url().endsWith('/api/manifest')&&r.request().method()==='POST');
    const pending=page.waitForEvent('download');
    await main.getByRole('button',{name:'Download Excel'}).click();
    assert.equal((await request).status(),200);
    const file=await pending;
    assert.ok(file.suggestedFilename().startsWith('Zingara_'+kind+'_Manifest_'));
    const book=new ExcelJS.Workbook();
    await book.xlsx.read(await file.createReadStream());
    return book;
  }
  await search.fill(ref);
  await main.getByRole('combobox',{name:'Booking status'}).selectOption('arrived');
  await list.getByText(/2 of 2 checked in/).waitFor();
  assert.equal(await list.getByRole('link').count(),1);
  const daily=await exportView('Daily');
  const sheet=daily.getWorksheet('Daily Manifest');
  assert.equal(sheet.getCell('A2').value,ref);
  assert.equal(sheet.getCell('A3').value,null);
  assert.equal(sheet.getCell('M2').value,balance/100);
  assert.equal(await list.getByText(/^Balance Due/).count(),1);
  const due=new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2}).format(balance/100);
  const flat=value=>value.replace(/\s/g,'');
  assert.equal(flat(await list.getByText(/^Balance Due/).innerText()),flat('Balance Due · '+due));
  await main.getByRole('combobox',{name:'Booking status'}).selectOption('partial');
  await list.getByText('No matching bookings.').waitFor();
  await main.getByRole('combobox',{name:'Booking status'}).selectOption('active');
  await main.getByRole('combobox',{name:'Sort by'}).selectOption('balance');
  await list.getByText(/2 of 2 checked in/).waitFor();
  await main.getByRole('button',{name:'Refresh manifest'}).click();
  await page.waitForLoadState('networkidle');
  await list.getByText(/2 of 2 checked in/).waitFor();
  try{
    await page.emulateMedia({media:'print'});
    assert.equal(await search.isVisible(),false);
    assert.ok(await list.isVisible());
    await page.emulateMedia({media:'screen'});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await main.getByRole('link',{name:'Floor manifest'}).click();
    const floor=main.getByRole('region',{name:'Floor tables'});
    await floor.waitFor();
    await page.waitForLoadState('networkidle');
    await search.fill(ref);
    await floor.getByText(ref,{exact:true}).first().waitFor();
    assert.equal(await floor.getByText(/^Balance Due/).count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    const workbook=await exportView('Floor');
    const lines=workbook.worksheets.flatMap(tab=>tab.getRows(2,tab.rowCount-1).filter(line=>line.getCell(7).value===ref));
    assert.equal(lines.reduce((n,line)=>n+Number(line.getCell(6).value),0),2);
    assert.equal(lines.reduce((n,line)=>n+Math.round(Number(line.getCell(12).value)*100),0),balance);
    await page.emulateMedia({media:'print'});
    assert.ok(await floor.isVisible());
    assert.equal(await search.isVisible(),false);
    await page.emulateMedia({media:'screen'});
    await main.getByRole('link',{name:'Back to arrivals'}).click();
    await main.getByRole('heading',{name:'Arrivals'}).waitFor();
    assert.equal(await main.getByRole('combobox',{name:'Performance'}).inputValue(),String(show));
    assert.deepEqual(evidence(),before);
    console.log('Daily manifest passed. Selected show, checked-in party, single balance, filters, refresh, print media, mobile and unchanged evidence.');
  }finally{await page.emulateMedia({media:'screen'});await page.setViewportSize(prior);}
}
