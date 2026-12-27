import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {api} from './qa-browser.mjs';

export async function dailyCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const path='/api/reports/daily';
  const get=async query=>{
    const response=await api(page.context(),path+'?'+query);
    assert.equal(response.status(),200);
    assert.match(response.headers()['cache-control'],/private.*no-store/);
    const result=await response.json();
    assert.doesNotMatch(JSON.stringify(result),/bookingReference|customerId|bookingRows|paymentRows/);
    return result;
  };
  const {last,first,permitted}=await get('');
  assert.equal(first,'2026-09-01');
  const selected=permitted[0];
  const activity=()=>qa.prepare(`SELECT count(*) n FROM events WHERE action='analytics.daily_exported'
    AND json_extract(data,'$.date')=? AND json_extract(data,'$.venue')=?`).get(first,selected).n;
  const before=activity();
  const native=qa.prepare("SELECT count(*) n FROM bookings WHERE imported=0 AND date(created,'+2 hours')=?").get(first).n;
  const pageResponse=await page.goto('/reports');
  assert.equal(pageResponse.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const date=main.getByLabel('Reporting date',{exact:true});
  const venue=main.getByRole('combobox',{name:'Venue',exact:true});
  const width=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Daily analytics',exact:true}).click();
  await main.getByRole('heading',{name:'Daily Analytics',exact:true}).waitFor();
  assert.equal(await date.inputValue(),last);
  await width();
  await venue.selectOption(selected);
  await date.fill(first);
  await main.getByRole('status').filter({hasText:'Generate the report'}).waitFor();
  assert.equal(await button('Download Excel').count(),0);
  await button('Generate Report').click();
  await page.waitForURL(url=>url.pathname==='/reports/daily'&&url.searchParams.get('date')===first&&url.searchParams.get('venue')===selected);
  await main.getByRole('heading',{name:'Day 1 · Online bookings'}).waitFor();
  const {report}=await get(new URL(page.url()).searchParams);
  assert.equal(report.dayNumber,1);
  assert.ok(report.summary.totalBookings<=native);
  if(!native)await main.getByText('No qualifying bookings for this day.',{exact:true}).waitFor();
  await page.reload();
  assert.equal(await date.inputValue(),first);
  assert.equal(await venue.inputValue(),selected);
  const previous=page.viewportSize();
  try{
    await page.setViewportSize({width:390,height:844});
    await width();
    const response=page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST');
    const pending=page.waitForEvent('download',{timeout:30000});
    await button('Download Excel').click();
    const result=await response;
    assert.equal(result.status(),200);
    assert.match(result.headers()['cache-control'],/private.*no-store/);
    const file=await pending;
    try{
      assert.equal(file.suggestedFilename(),report.filename);
      const chunks=[];
      for await(const chunk of await file.createReadStream())chunks.push(chunk);
      const zip=await JSZip.loadAsync(Buffer.concat(chunks));
      const sheets=await Promise.all([1,2,3,4,5].map(n=>zip.file('xl/worksheets/sheet'+n+'.xml').async('string')));
      const text=sheets.join('');
      assert.doesNotMatch(text,/Authoritative Production|LIVE PLATFORM|genuine communications|#DIV\/0!|#REF!/i);
      assert.match(sheets[0],/Isolated activity/);
      assert.match(sheets[0],/Apple Wallet data unavailable/);
      assert.match(sheets[1],/Customer PII excluded/);
      assert.equal(activity(),before+1);
    }finally{await file.delete()}
    for(const query of ['?venue=all&venue=cape-town','?date=2026-08-31','?format=xlsx'])
      assert.equal((await api(page.context(),path+query)).status(),400);
    return {day:report.dayNumber,bookings:report.summary.totalBookings,worksheets:5,mobile:true,private:true};
  }finally{if(previous)await page.setViewportSize(previous)}
}
