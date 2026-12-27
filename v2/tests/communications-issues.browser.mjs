import assert from 'node:assert/strict';

export async function issueNoticesCheck(page,id){
  assert.equal(process.env.Z2_QA,'1');
  assert.match(id,/^[0-9a-f-]{36}$/);
  const main=page.getByRole('main');
  const result=await page.goto('/communications',{waitUntil:'networkidle',timeout:20000});
  assert.equal(result.headers()['x-z2-qa'],'1');
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Issue resolutions',exact:true}).click({timeout:10000});
  await main.getByRole('heading',{name:'Issue resolutions'}).waitFor({timeout:10000});
  const ref='BUG-'+id.slice(0,8).toUpperCase();
  await main.getByLabel('Search resolutions').fill(ref);
  await main.getByRole('button',{name:'Search',exact:true}).click({timeout:10000});
  await page.waitForURL(url=>url.searchParams.get('q')===ref,{timeout:10000});
  const summary=main.locator('summary').filter({hasText:ref});
  await summary.click({timeout:10000});
  assert.equal(await summary.count(),1);
  await main.getByRole('link',{name:'Open issue',exact:true}).click({timeout:10000});
  await page.waitForURL(url=>url.pathname==='/issues'&&url.searchParams.get('id')===id,{timeout:10000});
  await main.locator('#report').getByText(new RegExp(ref)).first().waitFor({timeout:10000});
  console.log('Staff issue Communications history, scoped reference search and issue link passed.');
}
