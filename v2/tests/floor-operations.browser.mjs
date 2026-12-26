import {api} from './qa-browser.mjs';
import assert from 'node:assert/strict';

// Run only in the existing disposable browser harness after floorCheck.
export async function floorOperationsCheck(page){
  const target=new URL('/floor',page.url());
  assert.equal(target.hostname,'localhost');
  const opened=await page.goto(target.href);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const side=page.locator('aside');
  const button=name=>side.getByRole('button',{name,exact:true});
  const perform=async name=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/floor') && r.request().method()==='POST');
    await button(name).click();
    const result=await pending;
    const body=await result.json();
    assert.equal(result.status(),200,body.error);
    return body;
  };
  const selector=page.getByRole('combobox',{name:'Performance',exact:true});
  const start=Number(await selector.inputValue());
  const options=await selector.locator('option').evaluateAll(options=>options.map(o=>Number(o.value)));
  let show,sources;
  for(const id of [start,...options.slice(options.indexOf(start)+1,options.indexOf(start)+12)]){
    const response=await api(page.context(),'/api/floor?show='+id);
    assert.equal(response.status(),200);
    const plan=await response.json();
    if(!plan.editable)continue;
    const eligible=plan.units.filter(t=>!t.kind && t.max>0 && !t.assignment && !t.locked && t.status==='available' && !t.parent);
    sources=eligible.filter(t=>t.zone===eligible[0].zone);
    if(sources.length>=2){show=id;break;}
  }
  assert.ok(show,'Need a QA performance with two available physical members');
  if(show!==start)await page.goto('/floor?show='+show);
  const code='QA Floor '+Date.now();
  await side.getByRole('button',{name:/^Tables \d/}).click();
  await button('Add temporary table').click();
  await side.getByLabel('Table name').fill(code);
  await side.getByLabel('Seats',{exact:true}).fill('4');
  await side.getByLabel('Price per guest').fill('155.85');
  const created=await perform('Create table');
  const unit=created.units.find(t=>t.code===code);
  assert.equal(unit.price,15585);
  await button('Edit temporary table').click();
  await side.getByLabel('Availability').selectOption('disabled');
  await side.getByLabel('Seats',{exact:true}).fill('0');
  const blocked=await perform('Update table');
  assert.equal(blocked.units.find(t=>t.id===unit.id).status,'disabled');
  await page.reload();
  await side.getByRole('button',{name:/^Tables \d/}).click();
  await side.getByRole('searchbox').fill(code);
  await side.getByRole('button').filter({hasText:code}).click();
  await side.getByText(/Blocked|Disabled/).first().waitFor();
  await side.getByRole('button',{name:/^Back to tables/}).click();
  await side.getByRole('searchbox').fill(sources[0].code);
  await side.getByText('Table '+sources[0].code,{exact:true}).click();
  await button('Merge tables').click();
  await side.getByLabel('Add physical tables').selectOption(String(sources[1].id));
  const merged=await perform('Confirm merge');
  const parent=merged.units.find(t=>t.members?.includes(sources[0].id));
  assert.equal(parent.capacity,sources[0].capacity+sources[1].capacity);
  await button('Manage merged table').click();
  await button('Unmerge tables').click();
  const latest=await perform('Confirm unmerge');
  assert.equal(latest.units.some(t=>t.id===parent.id),false);
  assert.ok(latest.units.some(t=>t.id===sources[1].id&&t.status==='available'));
  await side.getByRole('button',{name:/^Back to tables/}).click();
  await button('Review seating plan').click();
  await side.getByRole('heading',{name:'Capacity by zone'}).waitFor();
  await button('Back').click();
  return {show,temporary:true,blocked:true,merge:true,restored:true,review:true};
}
