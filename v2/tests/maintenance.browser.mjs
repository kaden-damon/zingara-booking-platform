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
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Maintenance controls'}).click();
  const publicFlag=flag('Enable Public Maintenance'),staffFlag=flag('Enable Staff Maintenance');
  const scope=main.getByRole('combobox',{name:'Scope',exact:true});
  try{
    await button('Public Maintenance').click();
    await publicFlag.check();
    await button('Staff').click();
    await staffFlag.check();
    await button('Public').click();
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
    await button('Public Maintenance').click();
    await scope.selectOption('payments');
    await confirm();
    await page.goto('/book');
    await main.getByText('Secure online payments are temporarily unavailable. Existing bookings and tickets remain accessible.',{exact:true}).waitFor();
    await main.getByRole('heading',{name:'Step Into Zingara',exact:true}).waitFor();
    assert.equal(await button('Submit Enquiry').count(),0);
    await page.goto('/operations/maintenance');
    assert.equal(await select.inputValue(),'resolved');
    await button('Staff Maintenance').click();
    await staffFlag.uncheck();
    await button('Public').click();
    await publicFlag.uncheck();
    await scope.selectOption(original.config.public.scope);
    await flag('Booking Enquiry Form').setChecked(original.config.public.enquiryFormEnabled);
    await confirm();
    assert.deepEqual((await state()).config,original.config);
    await page.goto('/book');
    await main.getByRole('heading',{name:'Step Into Zingara',exact:true}).waitFor();
    return {confirmed:true,stale:true,scopes:true,bothVenues:true,captive:true,reopened:true};
  }finally{
    const current=await state();
    if(JSON.stringify(current.config)!==JSON.stringify(original.config)){
      const restored=await post(adminPath,{action:'save',config:original.config,revision:current.revision,confirmed:true});
      assert.equal(restored.status(),200);
    }
  }
}

// Called by the isolated reviewer checks before any grant and again after
// verified sign-in as a venue-scoped Box Office member.
export async function staffMaintenanceCheck(owner,page,role){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(role==='staff'||role==='guest');
  const post=(target,path,data)=>api(target.context(),path,{method:'POST',headers:{origin:'http://localhost:4270'},data});
  const state=await api(owner.context(),'/api/maintenance');
  assert.equal(state.status(),200);
  const {config,revision}=await state.json();
  assert.equal(config.staff.enabled,false);
  assert.equal(config.public.enabled,false);
  const save=(config,revision)=>post(owner,'/api/maintenance',{action:'save',config,revision,confirmed:true});
  const paused=await save({...config,staff:{...config.staff,enabled:true}},revision);
  assert.equal(paused.status(),200);
  const main=page.getByRole('main');
  const notice=main.getByRole('heading',{name:'Scheduled Maintenance',exact:true});
  const visit=async path=>{
    const opened=await page.goto(path);
    assert.equal(opened.headers()['x-z2-qa'],'1');
  };
  try{
    const status=await api(page.context(),'/api/maintenance/staff');
    assert.equal((await api(page.context(),'/api/maintenance')).status(),403);
    const mutation=await post(page,'/api/arrivals',{action:'inspect'});
    if(role==='staff'){
      assert.equal(status.status(),200);
      const staff=await status.json();
      assert.equal(staff.enabled,true);
      assert.ok(!('enabledBy' in staff)&&!('enquiries' in staff));
      assert.equal(mutation.status(),503);
      assert.equal((await mutation.json()).code,'STAFF_MAINTENANCE');
      await visit('/bookings');
      await notice.waitFor();
      await main.getByText('Estimated time remaining',{exact:true}).waitFor();
      await main.getByText(config.staff.message,{exact:true}).waitFor();
    }else{
      assert.equal(status.status(),403);
      assert.equal(mutation.status(),403);
    }
    await visit('/book?mine=1');
    await main.getByRole('heading',{name:'My bookings',exact:true}).waitFor();
    assert.equal(await notice.count(),0);
    await visit('/book');
    await main.getByRole('heading',{name:'Step Into Zingara',exact:true}).waitFor();
    assert.equal(await notice.count(),0);
    await visit('/security');
    assert.equal(await notice.count(),0);
  }finally{
    const restored=await save(config,revision+1);
    assert.equal(restored.status(),200);
    assert.deepEqual((await restored.json()).config,config);
  }
  if(role==='staff'){
    await visit('/bookings');
    assert.equal(await notice.count(),0);
    assert.equal((await (await api(page.context(),'/api/maintenance/staff')).json()).enabled,false);
    assert.notEqual((await post(page,'/api/arrivals',{action:'inspect'})).status(),503);
  }
  console.log('Maintenance checked with '+role+' access');
}
