import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from './qa-browser.mjs';

// The isolated guest harness has just saved and restored this two-person order.
export async function floorSeatsCheck(page,show,ref){
  const url='/floor?show='+show+'&booking='+encodeURIComponent(ref);
  const ctx=page.context();
  const read=async()=>{const response=await api(ctx,'/api/floor?show='+show);
    assert.equal(response.status(),200);return response.json()};
  let plan=await read();
  const party=()=>plan.parties.find(p=>p.ref===ref);
  const original=party().source,zone=party().zone;
  const originalCode=plan.units.find(t=>t.id===original).code;
  assert.equal(party().guests,2);
  const temporary=async(code,id)=>{
    const response=await api(ctx,'/api/floor',{method:'POST',headers:{origin:new URL(page.url()).origin},
      data:{show,key:randomUUID(),revision:plan.revision,action:'temporary',code,id,zone,capacity:id?0:2,disabled:!!id,price:null,note:''}});
    assert.equal(response.status(),200);
    plan=await response.json();
    return plan.units.find(t=>t.code===code);
  };
  const first=await temporary('A '+Date.now()),second=await temporary('B '+Date.now());
  const side=page.locator('aside'),button=name=>side.getByRole('button',{name,exact:true});
  const open=async(name='Individual seating')=>{
    const response=await page.goto(url);
    assert.equal(response.headers()['x-z2-qa'],'1');
    await button(name).click();
    await side.getByRole('heading',{name,exact:true}).waitFor();
  };
  const place=async(guest,table,chair)=>{
    const choose=(name,value)=>side.getByRole('combobox',{name,exact:true}).selectOption(String(value));
    await choose('Guest',guest);
    await choose('Destination table',table.id);
    await choose('Chair',chair);
    await button('Place guest').click();
  };
  const save=async(release=false,manual=false)=>{
    await button(release?'Release all tables':manual?'Review table set':'Review seating').click();
    const unlock=page.waitForResponse(r=>r.url().endsWith('/api/bookings/locks')&&r.request().postDataJSON()?.action==='release');
    const commit=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
    await button(release?'Confirm release':manual?'Save table set':'Save seating').click();
    const result=await commit;
    assert.equal(result.status(),200);
    assert.equal((await unlock).status(),200);
    plan=await read();
  };
  await open();
  await side.getByRole('combobox',{name:'Guest',exact:true}).selectOption('2');
  await page.getByRole('button',{name:'Table '+originalCode+' chair 1',exact:true}).press('Enter');
  assert.equal(await side.getByRole('combobox',{name:'Chair',exact:true}).inputValue(),'1');
  await place(2,first,2);
  await button('Undo').click();await button('Redo').click();
  await save();
  assert.deepEqual(party().seating.seats,[{guest:2,table:first.id,slot:2}]);
  await open();
  await side.getByRole('combobox',{name:'Guest',exact:true}).selectOption('2');
  await button('Add seat note').click();
  await side.getByRole('textbox',{name:/Seat note/}).fill('Leave room for the chair');
  const unlock=page.waitForResponse(r=>r.url().endsWith('/api/bookings/locks')&&r.request().postDataJSON()?.action==='release');
  const note=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
  await button('Save seat note').click();
  assert.equal((await note).status(),200);assert.equal((await unlock).status(),200);
  plan=await read();
  assert.equal(party().chairNotes[2],'Leave room for the chair');
  await open();await place(1,second,1);await save();
  assert.equal(party().claims.length,2);
  await open();await button('Clear selection').click();await save(true);
  assert.ok(party().eligible);
  assert.ok(!party().chairNotes);
  await open('Manual table set');
  const tables=side.getByRole('listbox',{name:'Booking tables',exact:true});
  await tables.selectOption([String(first.id),String(second.id)]);
  await button('Review table set').click();
  await button('Back to selection').click();
  assert.ok((await read()).parties.find(p=>p.ref===ref).eligible);
  await save(false,true);
  assert.deepEqual(party().tableSet.sources,[first.id,second.id]);
  assert.equal(party().seating,undefined);
  await open('Manual table set');
  assert.deepEqual((await tables.evaluate(t=>Array.from(t.selectedOptions,o=>Number(o.value)))).sort((a,b)=>a-b),[first.id,second.id]);
  await save(true,true);
  assert.ok(party().eligible&&party().released);
  await page.goto('/floor?show='+show);
  await side.getByRole('combobox',{name:'Seating status',exact:true}).selectOption('unassigned');
  await side.getByRole('searchbox').fill(ref);
  await side.getByRole('button').filter({hasText:ref}).waitFor();
  await button('Review seating plan').click();
  await side.getByRole('heading',{name:'Capacity by zone',exact:true}).waitFor();
  const refreshed=page.waitForResponse(r=>r.url().includes('/api/floor?')&&r.url().includes('review=1'));
  await button('Refresh seating plan').click();
  assert.equal((await refreshed).status(),200);
  await side.locator('details').filter({hasText:ref}).locator('summary').click();
  await side.getByRole('button',{name:new RegExp('^Review tables for '+ref+' ·')}).click();
  const options=side.getByRole('combobox',{name:'Available table',exact:true});
  await options.selectOption(String(first.id));
  const releasedEditor=page.waitForResponse(r=>r.url().endsWith('/api/bookings/locks')&&r.request().postDataJSON()?.action==='release');
  const assignment=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
  await button('Assign table').click();
  assert.equal((await assignment).status(),200);
  assert.equal((await releasedEditor).status(),200);
  await side.getByRole('heading',{name:'Capacity by zone',exact:true}).waitFor();
  plan=await read();
  assert.equal(party().source,first.id);
  await page.goto(url);
  await button('Release table').click();
  const clearing=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  assert.equal((await clearing).status(),200);
  plan=await read();
  assert.ok(party().eligible);
  await page.goto(url);
  await side.getByRole('button',{name:new RegExp('^Assign to '+originalCode+' ·')}).click();
  const pending=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  assert.equal((await pending).status(),200);
  plan=await read();
  assert.equal(party().source,original);
  await floorZoneCheck(page,show,ref,[first,second]);
  plan=await read();
  await temporary(first.code,first.id);await temporary(second.code,second.id);
  return {partial:true,split:true,wholeTableSet:true,zoneTableSet:true,reviewedChoice:true,release:true,restored:true};
}

export async function floorZoneCheck(page,show,ref,units){
  assert.equal(process.env.Z2_QA,'1');
  const ctx=page.context(),url='/floor?show='+show+'&booking='+encodeURIComponent(ref);
  const read=async()=>{
    const response=await api(ctx,'/api/floor?show='+show);
    assert.equal(response.status(),200);
    return (await response.json()).parties.find(p=>p.ref===ref);
  };
  const original=await read();
  assert.ok(original.source&&original.zoneReview);
  async function move(restore,adjust=false,set){
    const side=page.locator('aside'),button=name=>side.getByRole('button',{name,exact:true});
    const response=await page.goto(url);
    assert.equal(response.headers()['x-z2-qa'],'1');
    const review=page.waitForResponse(r=>r.url().endsWith('/api/floor/zone')&&r.request().method()==='POST');
    await button('Change zone').click();
    const result=await review;
    assert.equal(result.status(),200);
    const {targets,groups}=await result.json();
    const choose=side.getByRole('combobox',{name:'New table',exact:true});
    let selected;
    if(set){
      const group=groups.findIndex(g=>g.zone===original.zone&&set.every(t=>g.ids.includes(t.id)));
      assert.ok(group>=0);
      await choose.selectOption(String(-group-1));
      await side.getByRole('listbox',{name:'Destination tables',exact:true}).selectOption(set.map(t=>String(t.id)));
      const reviewed=page.waitForResponse(r=>r.url().endsWith('/api/floor/zone')&&r.request().method()==='POST');
      await button('Check selected tables').click();
      const inspected=await reviewed;
      assert.equal(inspected.status(),200);
      selected=(await inspected.json()).targets[0];
      assert.deepEqual(selected.tables,set.map(t=>t.id));
    }else{
      selected=restore?targets.find(t=>t.id===original.source):adjust?targets.find(t=>t.financial):targets[0];
      assert.ok(selected,'A second eligible price zone is required.');
      await choose.selectOption(String(selected.id));
    }
    if(adjust){
      assert.ok(selected.financial);
      await side.getByRole('combobox',{name:'Financial decision',exact:true}).selectOption('adjust');
    }
    await button('Review move').click();
    await side.getByText(adjust?/Financials:\s*(Charge upgrade|Reduce price)/:/Financials:\s*No change/).waitFor();
    await button('Cancel move').click();
    assert.notEqual((await read()).source,selected.id);
    await button('Review move').click();
    const unlock=page.waitForResponse(r=>r.url().endsWith('/api/bookings/locks')&&r.request().postDataJSON()?.action==='release');
    const commit=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
    await button('Confirm move').click();
    assert.equal((await commit).status(),200);
    assert.equal((await unlock).status(),200);
    const latest=await read();
    assert.equal(latest.zone,selected.zone);
    if(set){
      assert.deepEqual(latest.tableSet.sources,selected.tables);
      assert.deepEqual(latest.claims.sort(),set.map(t=>t.code).sort());
      assert.equal(latest.seating,undefined);
      return;
    }
    assert.equal(latest.source,selected.id);
    assert.deepEqual(latest.claims,[selected.code]);
    if(adjust){
      await page.goto('/bookings?selected='+encodeURIComponent(ref));
      await page.getByRole('tab',{name:'Activity',exact:true}).click();
      const activity=page.getByRole('region',{name:'Booking activity'});
      await activity.getByText('Seating zone changed · '+(selected.financial.decision==='charge'?'Upgrade charged':'Price reduced'),
        {exact:true}).first().waitFor();
      return selected.financial;
    }
  }
  await move(false);
  await move(true,false,units);
  const first=await move(false,true),back=await move(true,true);
  assert.notEqual(first.decision,back.decision);
  assert.deepEqual(back.after,first.before);
  assert.deepEqual(back.before,first.after);
  assert.deepEqual((await read()).claims,original.claims);
  return {confirmed:true,cancelled:true,restored:true};
}
