import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

export async function maintenanceCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const flag=name=>main.getByRole('checkbox',{name,exact:true});
  const adminPath='/api/maintenance';
  const post=(path,data)=>api(page.context(),path,{method:'POST',headers:{origin:'http://localhost:4270'},data});
  const state=async()=>{
    const response=await api(page.context(),adminPath);
    assert.equal(response.status(),200);
    return response.json();
  };
  const write=async(path,operation,status=200)=>{
    const reply=page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='POST');
    await operation();
    const response=await reply;
    assert.equal(response.status(),status);
    return response.json();
  };
  const confirm=async()=>{
    await button('Save Maintenance').click();
    await main.getByRole('heading',{name:'Confirm maintenance changes'}).waitFor();
    await write(adminPath,()=>button('Confirm changes').click());
    await main.getByText('Maintenance saved.',{exact:true}).waitFor();
  };
  const original=await state();
  assert.equal(original.config.public.enabled,false);
  assert.equal(original.config.staff.enabled,false);
  const opened=await page.goto('/operations');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  await main.getByRole('link',{name:'Maintenance Controls'}).click();
  const publicFlag=flag('Enable Public Maintenance'),staffFlag=flag('Enable Staff Maintenance');
  const scope=main.getByRole('combobox',{name:'Scope',exact:true});
  try{
    await publicFlag.check();
    await staffFlag.check();
    await flag('Booking Enquiry Form').check();
    await scope.selectOption('bookings');
    await button('Save Maintenance').click();
    await button('Back').click();
    assert.equal((await state()).revision,original.revision);
    await confirm();
    const saved=await state();
    assert.equal(saved.revision,original.revision+1);
    assert.equal(saved.config.staff.enabled,true);
    assert.equal((await post(adminPath,{action:'save',config:original.config,revision:original.revision,confirmed:true})).status(),409);
    const status=await (await api(page.context(),'/api/maintenance/public')).json();
    assert.ok(!('enabledBy' in status)&&!('staff' in status)&&!('enquiries' in status));
    assert.equal((await post('/api/book',{action:'review',draft:{kind:'booking'}})).status(),503);
    for(const city of ['cape-town','johannesburg']){
      await page.goto('/book?venue='+city);
      await main.getByRole('heading',{name:'Booking Enquiry',exact:true}).waitFor();
      await main.getByText('Estimated time remaining',{exact:true}).waitFor();
      assert.equal(await main.getByRole('link',{name:'Find My Booking'}).getAttribute('href'),'/book?mine=1');
    }
    await main.getByLabel('Full Name *').fill('Fictional Guest');
    await main.getByLabel('Mobile Number *').fill('000 000 0000');
    await main.getByLabel('Email Address *').fill('maintenance.'+Date.now()+'@example.invalid');
    await main.getByLabel('Preferred Show / Date').fill('Friday');
    await main.getByLabel('Pax *').fill('3');
    await main.getByLabel('Seating Preference').fill('Middle Ring');
    await main.getByRole('combobox',{name:/Preferred City/}).selectOption('Johannesburg');
    await main.getByLabel('Notes').fill('Fictional isolated enquiry');
    const {enquiry}=await write('/api/maintenance/public',()=>button('Submit Enquiry').click(),201);
    assert.match(enquiry.reference,/^MBE-[A-F0-9]{8}$/);
    await main.getByText('Enquiry received · '+enquiry.reference+'. Our Box Office team will contact you.',{exact:true}).waitFor();
    await main.getByRole('link',{name:'Find My Booking'}).click();
    await main.getByRole('heading',{name:'My bookings',exact:true}).waitFor();
    await page.goto('/operations/maintenance');
    const row=main.getByRole('article').filter({hasText:enquiry.reference});
    await row.getByText('Fictional isolated enquiry',{exact:true}).waitFor();
    const select=row.getByRole('combobox',{name:'Status',exact:true});
    await write(adminPath,()=>select.selectOption('contacted'));
    await page.reload();
    assert.equal(await select.inputValue(),'contacted');
    await write(adminPath,()=>select.selectOption('resolved'));
    await scope.selectOption('payments');
    await confirm();
    await page.goto('/book');
    await main.getByText('Secure online payments are temporarily unavailable. Existing bookings and tickets remain accessible.',{exact:true}).waitFor();
    await main.getByRole('heading',{name:'Book your evening',exact:true}).waitFor();
    assert.equal(await button('Submit Enquiry').count(),0);
    await page.goto('/operations/maintenance');
    assert.equal(await select.inputValue(),'resolved');
    await publicFlag.uncheck();
    await staffFlag.uncheck();
    await scope.selectOption(original.config.public.scope);
    await flag('Booking Enquiry Form').setChecked(original.config.public.enquiryFormEnabled);
    await confirm();
    assert.deepEqual((await state()).config,original.config);
    await page.goto('/book');
    await main.getByRole('heading',{name:'Book your evening',exact:true}).waitFor();
    return {confirmed:true,stale:true,scopes:true,bothVenues:true,captive:true,reopened:true};
  }finally{
    const current=await state();
    if(JSON.stringify(current.config)!==JSON.stringify(original.config)){
      const restored=await post(adminPath,{action:'save',config:original.config,revision:current.revision,confirmed:true});
      assert.equal(restored.status(),200);
    }
  }
}
