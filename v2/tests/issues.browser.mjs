import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {api} from './qa-browser.mjs';
import sharp from 'sharp';

export async function issuesCheck(page,qa){
  const opened=await page.goto('/issues');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const title='Fictional venue check '+randomUUID().slice(0,7);
  const report=page.locator('#report');
  const submit=async(name,method='POST')=>{
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url().includes('/api/admin/issues')&&r.request().method()===method),
      report.getByRole('button',{name,exact:true}).click()
    ]);
    assert.equal(response.status(),200);
  };
  await report.getByLabel('Title').fill(title);
  await report.getByLabel('Description').fill('Fictional ticket layout report');
  await submit('Submit issue');
  await report.getByRole('heading',{name:title}).waitFor();
  const id=new URL(page.url()).searchParams.get('id');
  assert.ok(id);
  const image=await sharp({create:{width:40,height:24,channels:3,background:'#ad9658'}}).png().toBuffer();
  await report.getByLabel('Private image').setInputFiles({name:'illustration.png',mimeType:'image/png',buffer:image});
  await submit('Attach image');
  const link=report.getByRole('link',{name:'Download image 1'});
  await link.waitFor();
  const downloaded=await api(page.context(),await link.getAttribute('href'));
  assert.equal(downloaded.headers()['content-type'],'image/png');
  assert.equal((await sharp(await downloaded.body()).metadata()).width,40);
  const status=report.locator('select[name=status]');
  await status.selectOption('in_progress');
  await submit('Save issue','PATCH');
  await report.locator('small').filter({hasText:/In Progress$/}).first().waitFor();
  await page.reload();
  assert.equal(await status.inputValue(),'in_progress');
  await status.selectOption('completed');
  await report.getByLabel('Resolution for reporter').fill('Please open your ticket again.');
  await report.getByLabel('I verified the fix').check();
  await submit('Save issue','PATCH');
  await report.getByText('Resolution notice · local inbox').waitFor();
  await page.reload();
  assert.equal(await status.inputValue(),'completed');
  assert.equal(qa.prepare('SELECT count(*) n FROM issue_notices WHERE issue=? AND cc IS NULL').get(id).n,1);
  await (await import('./communications-issues.browser.mjs')).issueNoticesCheck(page,id);
  console.log('Fictional staff issue, private image, status, verified completion and one local notification passed');
}
