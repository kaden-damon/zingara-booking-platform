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
      committed=await route.fetch({maxRedirects:0});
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
    return {show:196,tables:saved.units.length,revision:restored.revision,stale:409,lostResponseRetry:409,draftRetained:true,restored:true};
  } finally { await second.close(); }
}
