import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ExcelJS from 'exceljs';

export async function promoRegisterCheck(page,ref,code){
  assert.equal(process.env.Z2_QA,'1');
  const saved=code.trim().toUpperCase();
  const visit=async path=>{
    const response=await page.goto(path,{waitUntil:'networkidle',timeout:20000});
    assert.equal(response.headers()['x-z2-qa'],'1');
    assert.equal(response.status(),200);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  };
  const main=page.getByRole('main');
  await visit('/bookings?q='+encodeURIComponent(ref));
  await main.locator('summary').filter({hasText:'More filters'}).click({timeout:10000});
  const promo=main.getByRole('combobox',{name:'Promo Code',exact:true});
  await promo.selectOption(saved,{timeout:10000});
  await main.getByRole('button',{name:'Apply',exact:true}).click({timeout:10000});
  await page.waitForURL(url=>url.searchParams.get('promo')===saved&&url.searchParams.get('q')===ref,{timeout:10000});
  await main.getByText(ref,{exact:true}).click({timeout:10000});
  const details=page.getByRole('dialog',{name:'Booking details'});
  await details.getByRole('tab',{name:'Payment',exact:true}).click();
  await details.getByText(saved,{exact:true}).waitFor({timeout:10000});
  assert.equal(await details.locator('dt').filter({hasText:/^Redemption$/}).locator('xpath=following-sibling::dd[1]').innerText({timeout:10000}),'Confirmed');
  const label=await details.locator('dt').filter({hasText:/^Discount$/}).locator('xpath=following-sibling::dd[1]').innerText({timeout:10000});
  assert.match(label,/effective/);
  const value=await details.locator('dt').filter({hasText:/^Discount Value$/}).locator('xpath=following-sibling::dd[1]').innerText({timeout:10000});
  assert.match(value,/R/);
  await details.getByRole('button',{name:'Close booking'}).click({timeout:10000});
  await page.waitForURL(url=>!url.searchParams.has('selected'),{timeout:10000});
  await main.getByRole('link',{name:'Report',exact:true}).click({timeout:10000});
  await page.waitForURL(url=>url.pathname==='/reports'&&url.searchParams.get('promo')===saved,{timeout:10000});
  assert.equal(await promo.inputValue({timeout:10000}),saved);
  await main.getByText('Confirmed · 1 booking',{exact:true}).waitFor({timeout:10000});
  await main.getByRole('link',{name:saved,exact:true}).waitFor({timeout:10000});
  const summary=main.getByText('Promo codes · 1 confirmed redemption',{exact:true});
  await summary.waitFor({timeout:10000});
  await main.getByText('Discount Value · '+value,{exact:true}).waitFor({timeout:10000});
  const files={};
  for(const format of ['CSV','Excel']){
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:15000}),
      main.getByRole('button',{name:format,exact:true}).click({timeout:10000})]);
    const path=await download.path();
    if(format==='CSV')files.csv=readFileSync(path,'utf8');
    else{
      const workbook=new ExcelJS.Workbook();
      await workbook.xlsx.readFile(path);
      const sheet=workbook.getWorksheet('Bookings');
      assert.equal(sheet.rowCount,2);
      assert.equal(sheet.getCell('A2').value,ref);
      assert.equal(sheet.getCell('Q2').value,saved);
      assert.equal(sheet.getCell('T2').value,label);
      assert.equal(sheet.getCell('U2').value,'Confirmed');
      files.discount=sheet.getCell('S2').value;
    }
    await download.delete();
  }
  assert.ok(files.discount>0);
  const money=new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2});
  assert.equal(value.replace(/\s/g,''),money.format(files.discount).replace(/\s/g,''));
  assert.ok(files.csv.includes(ref)&&files.csv.trimEnd().endsWith('"Confirmed"')&&files.csv.includes('"'+saved+'"')&&files.csv.includes(','+files.discount.toFixed(2)+','));
  console.log('Promo register, saved redemption detail, filtered report and both promo exports passed.');
}
