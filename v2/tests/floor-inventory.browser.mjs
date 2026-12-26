import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

// After calendarCheck in the same isolated owner session. Retain the original
// physical table IDs, public offer and configuration when this check finishes.
export async function floorInventoryCheck(page){
  const calendar=await api(page.context(),'/api/calendar?month=2098-10');
  assert.equal(calendar.status(),200);
  const shows=(await calendar.json()).performances;
  const show=shows.find(p=>p.date==='2098-10-16'&&p.status==='inactive'&&!p.buyout&&p.guests===0)?.id;
  assert.ok(show,'Create the inactive fictional performance first');
  const side=page.locator('aside');
  const button=name=>page.getByRole('button',{name,exact:true});
  const open=async()=>{
    const response=await page.goto('/floor?show='+show);
    assert.equal(response.headers()['x-z2-qa'],'1');
    await page.getByRole('button',{name:/^Table 402,/}).click();
    await side.getByRole('heading',{name:'Table 402',exact:true}).waitFor();
  };
  const commit=async label=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
    await button(label).click();
    const response=await pending;
    assert.equal(response.status(),200);
    const plan=await response.json();
    return plan.units.find(t=>t.code==='402');
  };
  await open();
  await page.getByRole('combobox',{name:'Snap mode'}).selectOption('grid');
  await button('Zoom in').click();await button('Fit floor').click();
  await button('Full screen').click();await button('Exit full screen').click();
  await side.locator('summary').filter({hasText:'Shape and dimensions'}).click();
  await side.getByRole('combobox',{name:'Shape',exact:true}).selectOption('rectangular');
  await side.getByRole('spinbutton',{name:'Width'}).fill('46');
  await side.getByRole('spinbutton',{name:'Height'}).fill('27');
  await button('Apply dimensions').click();
  const shaped=await commit('Save');
  assert.deepEqual(shaped.shape,{kind:'rectangular',width:46,height:27});
  await open();
  await side.locator('summary').filter({hasText:'Shape and dimensions'}).click();
  await button('Reset shape').click();
  await button('Undo').click();await button('Redo').click();
  assert.ok(!(await commit('Save')).shape);
  const configure=async seats=>{
    await button('Configure table').click();
    await side.getByRole('spinbutton',{name:'Physical chairs'}).fill(String(seats));
    if(seats)await side.getByRole('combobox',{name:'Table state'}).selectOption('available');
    await button('Review configuration').click();
    return commit('Confirm configuration');
  };
  await open();
  const blocked=await configure(0);
  assert.equal(blocked.capacity,0);
  assert.equal(blocked.configuration.state,'disabled');
  await open();
  const restored=await configure(shaped.capacity);
  assert.equal(restored.id,shaped.id);
  assert.equal(restored.capacity,shaped.capacity);
  assert.equal(restored.status,'available');
  return {show,geometry:true,disabled:true,restored:true};
}
