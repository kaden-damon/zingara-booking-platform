import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from './qa-browser.mjs';

// Called by the isolated Corporate Direct and Standard mixed-party journeys.
export async function floorContractCheck(page,show,ref,standard=false,splitComp=false){
  assert.equal(process.env.Z2_QA,'1');
  const previous=page.url();
  const href='/floor?show='+show+'&booking='+encodeURIComponent(ref);
  const read=async()=>{
    const response=await api(page.context(),'/api/floor?show='+show);
    assert.equal(response.status(),200);
    const plan=await response.json(),party=plan.parties.find(p=>p.ref===ref);
    assert.ok(party.contract);
    assert.equal(!!party.contract.standard,standard);
    assert.equal(party.eligible,false);
    return {plan,party};
  };
  const fits=(t,zone,pax)=>t.zone===zone&&t.status==='available'&&(!t.kind||standard)&&
    !t.assignment&&!t.locked&&!t.parent&&t.max>=pax&&t.min<=pax;
  const temporary=async(plan,id)=>{
    const code='QA Standard '+ref;
    const response=await api(page.context(),'/api/floor',{method:'POST',headers:{origin:new URL(previous).origin},
      data:{action:'temporary',show,id,key:randomUUID(),revision:plan.revision,zone:'golden-circle',
        code,capacity:id?0:3,disabled:!!id,note:'',price:null}});
    assert.equal(response.status(),200);
    const unit=(await response.json()).units.find(t=>t.code===code);
    assert.equal(unit.status,id?'disabled':'available');
    return unit.id;
  };
  let added;
  if(standard&&!splitComp){
    const {plan,party}=await read();
    assert.deepEqual(party.contract.zones,[{zone:'golden-circle',guests:3,tables:[]}]);
    if(!plan.units.some(t=>fits(t,'golden-circle',3)))added=await temporary(plan);
  }
  const side=page.locator('aside');
  const open=async()=>{
    const response=await page.goto(href);
    assert.equal(response.headers()['x-z2-qa'],'1');
    if(standard){
      await side.getByText('Standard',{exact:true}).waitFor();
      assert.equal(await side.getByRole('link',{name:/Corporate agreement/}).count(),0);
    }
    await side.getByRole('button',{name:'Assign zone tables'}).click();
  };
  const operation=async(zone,release=false)=>{
    const {plan,party}=await read(),allocation=party.contract.zones.find(z=>z.zone===zone);
    assert.ok(allocation);
    await open();
    await side.getByRole('combobox',{name:'Allocated zone',exact:true}).selectOption(zone);
    const table=plan.units.find(t=>fits(t,zone,allocation.guests));
    if(!release){
      assert.ok(table,'Need a fitting table in '+zone);
      await side.getByRole('listbox',{name:'Zone tables',exact:true}).selectOption(String(table.id));
    }
    await side.getByRole('button',{name:release?'Release zone tables':'Review zone tables'}).click();
    const unlock=page.waitForResponse(r=>r.url().endsWith('/api/bookings/locks')&&r.request().postDataJSON()?.action==='release');
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
    await side.getByRole('button',{name:release?'Confirm zone release':'Save zone tables'}).click();
    const result=await pending;
    assert.equal(result.status(),200);
    assert.equal((await unlock).status(),200);
    const latest=(await read()).party;
    assert.deepEqual(latest.contract.zones.find(z=>z.zone===zone).tables,release?[]:[table.id]);
    assert.deepEqual(latest.contract.zones.filter(z=>z.zone!==zone),party.contract.zones.filter(z=>z.zone!==zone));
  };
  await operation('golden-circle');
  if(!standard||splitComp)await operation('middle-ring');
  if(splitComp){
    assert.equal((await read()).party.claims.length,2);
    await page.goto(previous);
    return {show,zones:2,released:false};
  }
  assert.equal((await read()).party.claims.length,standard?1:2);
  if(!standard)await operation('middle-ring',true);
  await operation('golden-circle',true);
  assert.equal((await read()).party.claims.length,0);
  if(added)await temporary((await read()).plan,added);
  await page.goto(previous);
  return {show,zones:standard?1:2,released:true};
}
