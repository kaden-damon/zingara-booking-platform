import {forward} from './qa-browser.mjs';
import assert from 'node:assert/strict';

export async function floorCheck(page) {
  const target = new URL('/floor?show=196',page.url());
  assert.equal(target.hostname,'localhost');
  const second = await page.context().newPage();
  const notes = p=>p.getByLabel('Table notes');
  const save = async (p,status,retry)=>{
    const response=p.waitForResponse(r=>r.url().endsWith('/api/floor') && r.request().method()==='POST');
    await p.getByRole('button',{name:'Save',exact:true}).click();
    const result=await response;
    assert.equal(result.status(),status);
    if (retry) assert.deepEqual(result.request().postDataJSON(),retry);
    if (status===200) await p.getByText('Saved',{exact:true}).waitFor({state:'attached'});
    return result.json();
  };
  async function select(p) {
    await p.getByRole('button',{name:/^Table 404,/}).click();
    await notes(p).waitFor();
  }
  try {
    await Promise.all([page.goto(target.href),second.goto(target.href)]);
    await select(page); await select(second);
    const original=await notes(page).inputValue();
    const first='Leave room on the aisle side.';
    const later='Check the aisle before doors open.';
    await page.getByRole('button',{name:'Rotate right'}).click();
    await page.getByRole('button',{name:'Undo'}).click();
    await page.getByRole('button',{name:'Redo'}).click();
    await notes(page).fill(first);
    // Commit on the QA server, then drop only the response to the first tab.
    let committed,request;
    await page.route(target.origin+'/api/floor',async route=>{
      request=route.request().postDataJSON();
      committed=await forward(route);
      await route.abort('failed');
    },{times:1});
    await page.getByRole('button',{name:'Save',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Save could not be confirmed'}).waitFor();
    assert.equal(committed.status(),200);
    assert.equal(await notes(page).inputValue(),first);
    const result=await committed.json();
    const table=result.units.find(t=>t.code==='404');
    assert.equal(table.note,first);
    await notes(second).fill(later);
    await save(second,409);
    await second.getByRole('button',{name:'Review my edits on latest'}).click();
    assert.equal(await notes(second).inputValue(),later);
    const saved=await save(second,200);
    assert.equal(saved.revision,result.revision+1);
    assert.equal(saved.units.find(t=>t.code==='404').r,table.r);
    await save(page,409,request);
    const checkConflict=async()=>{
      await page.getByRole('heading',{name:'Review changes'}).waitFor();
      await page.getByText(/^Saved ·/).filter({hasText:later}).waitFor();
      await page.getByText(/^Draft ·/).filter({hasText:first}).waitFor();
    };
    await checkConflict();
    page.once('dialog',dialog=>dialog.accept());
    await page.reload();
    await checkConflict();
    await page.getByRole('button',{name:'Discard my draft'}).click();
    await select(page);
    assert.equal(await notes(page).inputValue(),later);
    await page.getByRole('button',{name:'Rotate left'}).click();
    await notes(page).fill(original);
    const restored=await save(page,200);
    assert.equal(restored.units.find(t=>t.code==='404').r,(table.r+345)%360);
    const finished=await checkLayouts(page,save,select,restored);
    return {layouts:true,show:196,tables:saved.units.length,revision:finished.revision,stale:409,lostResponseRetry:409,draftRetained:true,restored:true};
  } finally { await second.close(); }
}

// Exercise the same owner session and booking just saved through the guest journey.
export async function assignmentCheck(page,show,ref) {
  const target=new URL('/floor?show='+show+'&booking='+encodeURIComponent(ref),page.url());
  assert.equal(target.hostname,'localhost');
  const opened=await page.goto(target.href);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const side=page.locator('aside');
  const button=(name)=>page.getByRole('button',{name,exact:true});
  const save=async()=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/floor')&&r.request().method()==='POST');
    await button('Save').click();
    const res=await pending;
    assert.equal(res.status(),200);
    await page.getByText('Saved',{exact:true}).waitFor({state:'attached'});
    return res.json();
  };
  const firstTable=async()=>{
    await side.getByRole('link').filter({hasText:ref}).waitFor();
    return (await side.getByRole('heading').innerText()).replace(/^Table /,'');
  };
  const initial=await firstTable();
  const select=side.getByRole('combobox',{name:'Move booking'});
  let current=initial;
  const previous=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  try{
    if(await select.count()){
      await select.selectOption({index:1});
      await button('Cancel move from '+initial).click();
      assert.equal(await button('Save').isDisabled(),true);
      await select.selectOption({index:1});
      const moved=await save();
      const party=moved.parties.find(p=>p.ref===ref);
      const claims=moved.units.filter(u=>u.assignment===party.id);
      assert.equal(claims.length,1);
      current=claims[0].code;
      assert.notEqual(current,initial);
      await page.reload();
      assert.equal(await firstTable(),current);
    }
    await button('Release table').click();
    await side.getByText(/Release pending/).waitFor();
    await button('Undo').click();
    assert.equal(await button('Save').isDisabled(),true);
    await button('Redo').click();
    const released=await save();
    assert.ok(released.parties.some(p=>p.ref===ref&&p.eligible));
    await page.goto('/bookings?selected='+encodeURIComponent(ref));
    await page.getByRole('tab',{name:'Activity',exact:true}).click();
    const timeline=page.getByRole('region',{name:'Booking activity'});
    await timeline.getByText('Table '+current+' released',{exact:true}).first().waitFor();
    if(current!==initial)await timeline.getByText('Moved from table '+initial+' to '+current,{exact:true}).first().waitFor();
    await page.getByRole('tab',{name:'Booking',exact:true}).click();
    await page.getByRole('dialog').getByRole('link',{name:'Floor Studio'}).click();
    await side.getByText(ref,{exact:true}).first().waitFor();
    await side.getByRole('button',{name:new RegExp('^Assign to '+initial+' ·')}).click();
    const restored=await save();
    assert.equal(restored.units.find(u=>u.code===initial).assignment,restored.parties.find(p=>p.ref===ref).id);
    await page.reload();
    assert.equal(await firstTable(),initial);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    console.log('Saved assignment, move, release, timeline and reload',{moved:initial!==current,released:true,restored:true});
  }finally{await page.setViewportSize(previous);}
}

async function checkLayouts(page,save,select,original) {
  const button=(name)=>page.getByRole('button',{name,exact:true});
  const heading=page.getByRole('heading',{name:'Venue layouts'});
  const choice=page.getByRole('combobox',{name:'Layout',exact:true});
  const field=page.getByLabel('Layout name');
  const label='Aisle '+Date.now();
  const operate=async(action,name)=>{
    if(name)await field.fill(name);
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/floor/layouts')&&r.request().method()==='POST');
    await button(action).click();
    const res=await pending;
    assert.equal(res.status(),200);
    const result=await res.json();
    await page.getByText(result.name+' saved · Version '+result.revision,{exact:true}).waitFor();
    await page.getByText(/matched tables/).waitFor();
    return result;
  };
  const back=()=>page.getByRole('button',{name:/^Back to /}).click();
  await back();
  await button('Layouts').click();
  await heading.waitFor();
  const created=await operate('Save current floor as new',label);
  const copy=await operate('Duplicate',label+' copy');
  assert.notEqual(copy.id,created.id);
  const renamed=await operate('Rename',label+' spare');
  assert.equal(renamed.id,copy.id);
  assert.equal(renamed.revision,2);
  await select(page);
  await button('Rotate right').click();
  const changed=await save(page,200);
  await back();
  await choice.selectOption(created.id);
  const update=await operate('Update from current floor');
  assert.equal(update.revision,2);
  assert.equal(update.id,created.id);
  const apply=button('Apply to this show');
  await choice.selectOption(renamed.id);
  await apply.click();
  await button('Undo').click();
  assert.equal(await button('Save').isDisabled(),true);
  await button('Redo').click();
  const restored=await save(page,200);
  assert.deepEqual(restored.units,original.units);
  await page.reload();
  await button('Layouts').click();
  await choice.selectOption(created.id);
  await apply.click();
  const updated=await save(page,200);
  assert.deepEqual(updated.units,changed.units);
  await choice.selectOption(renamed.id);
  await apply.click();
  const finished=await save(page,200);
  assert.deepEqual(finished.units,original.units);
  return finished;
}
