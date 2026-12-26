import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

// Called by the isolated Corporate Direct journey on its saved party.
export async function floorContractCheck(page,show,ref){
  const previous=page.url();
  const href='/floor?show='+show+'&booking='+encodeURIComponent(ref);
  const read=async()=>{
    const response=await api(page.context(),'/api/floor?show='+show);
    assert.equal(response.status(),200);
    const plan=await response.json(),party=plan.parties.find(p=>p.ref===ref);
    assert.ok(party.contract);
    return {plan,party};
  };
  const side=page.locator('aside');
  const open=async()=>{
    const response=await page.goto(href);
    assert.equal(response.headers()['x-z2-qa'],'1');
    await side.getByRole('button',{name:'Assign zone tables'}).click();
  };
  const operation=async(zone,release=false)=>{
    const {plan,party}=await read(),allocation=party.contract.zones.find(z=>z.zone===zone);
    assert.ok(allocation);
    await open();
    await side.getByRole('combobox',{name:'Allocated zone',exact:true}).selectOption(zone);
    const table=plan.units.find(t=>t.zone===zone&&t.status==='available'&&!t.kind&&
      !t.assignment&&!t.locked&&!t.parent&&t.max>=allocation.guests&&t.min<=allocation.guests);
    if(!release){
      assert.ok(table,'Need a fitting physical table in '+zone);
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
  await operation('golden-circle');await operation('middle-ring');
  assert.equal((await read()).party.claims.length,2);
  await operation('middle-ring',true);await operation('golden-circle',true);
  assert.equal((await read()).party.claims.length,0);
  await page.goto(previous);
  return {show,zones:2,released:true};
}
