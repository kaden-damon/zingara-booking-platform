import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {api} from './qa-browser.mjs';
import sharp from 'sharp';

export async function issuesCheck(page,qa){
  const opened=await page.goto('/issues');
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const title='Fictional venue check '+randomUUID().slice(0,7);
  await page.getByRole('button',{name:'Report an issue'}).click();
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
  const image=await sharp({create:{width:40,height:24,channels:3,background:'#ad9658'}}).png().toBuffer();
  const clip=readFileSync(new URL('./issues-sample.mp4',import.meta.url));
  const picker=report.getByLabel('Private attachments');
  await picker.setInputFiles([
    {name:'illustration.png',mimeType:'image/png',buffer:image},
    {name:'clip.mp4',mimeType:'video/mp4',buffer:clip},
    {name:'remove.png',mimeType:'image/png',buffer:image}
  ]);
  await report.getByRole('button',{name:'Remove remove.png'}).click();
  // Lose one response after the isolated listener commits the real upload.
  const path='**/api/admin/issues?upload=true*';
  let interrupted=false;
  const interrupt=async route=>{
    const request=route.request(),headers=request.headers();
    if(headers['x-file-name']!=='clip.mp4'||interrupted)return route.continue();
    const url=new URL(request.url());
    assert.equal(url.origin,'http://localhost:4270');
    const actual=await api(page.context(),url.pathname+url.search,{method:'POST',data:request.postDataBuffer(),
      headers:{origin:url.origin,'content-type':headers['content-type'],'x-file-name':headers['x-file-name'],
        'x-issue-revision':headers['x-issue-revision']}});
    assert.equal(actual.status(),200);
    interrupted=true;
    return route.abort('failed');
  };
  await page.route(path,interrupt);
  try{
    await submit('Submit issue');
    await report.getByRole('alert').filter({hasText:'clip.mp4'}).waitFor();
    assert.equal(interrupted,true);
    assert.equal(await report.getByRole('button',{name:'Remove illustration.png'}).count(),0);
  }finally{await page.unroute(path,interrupt)}
  await submit('Retry attachments');
  await page.getByRole('dialog',{name:title}).waitFor();
  const id=new URL(page.url()).searchParams.get('id');
  assert.ok(id);
  assert.equal(qa.prepare("SELECT count(*) n FROM issue_changes WHERE json_extract(data,'$.title')=?").get(title).n,1);
  assert.equal(qa.prepare('SELECT count(*) n FROM issue_media WHERE issue=?').get(id).n,2);
  const link=report.getByRole('link',{name:'Download illustration.png'});
  await link.waitFor();
  const downloaded=await api(page.context(),await link.getAttribute('href'));
  assert.equal(downloaded.headers()['content-type'],'image/png');
  assert.deepEqual(await downloaded.body(),image);
  assert.equal((await sharp(await downloaded.body()).metadata()).width,40);
  await report.getByRole('button',{name:'Preview illustration.png'}).click();
  await report.getByAltText('illustration.png').evaluate(el=>el.decode());
  const video=report.getByRole('link',{name:'Download clip.mp4'});
  const file=await api(page.context(),await video.getAttribute('href'));
  assert.equal(file.headers()['content-type'],'video/mp4');
  assert.deepEqual(await file.body(),clip);
  await report.getByRole('button',{name:'Preview clip.mp4'}).click();
  const dimensions=await report.locator('video').evaluate(async video=>{
    video.muted=true;
    await Promise.race([video.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Video unavailable')),5000))]);
    video.pause();
    return [video.videoWidth,video.videoHeight];
  });
  assert.deepEqual(dimensions,[16,16]);
  await report.getByRole('button',{name:'Close preview clip.mp4'}).click();
  const mov=readFileSync(new URL('./issues-sample.mov',import.meta.url));
  await picker.setInputFiles({name:'clip.mov',mimeType:'video/quicktime',buffer:mov});
  await submit('Attach files');
  await report.getByRole('link',{name:'Download clip.mov'}).waitFor();
  assert.equal(qa.prepare('SELECT count(*) n FROM issue_media WHERE issue=?').get(id).n,3);
  const status=report.locator('select[name=status]');
  await status.selectOption('in_progress');
  await submit('Save issue','PATCH');
  await report.locator('small').filter({hasText:/In Progress$/}).first().waitFor();
  await page.reload();
  assert.equal(await status.inputValue(),'in_progress');
  assert.equal(await picker.count(),0);
  await report.getByRole('link',{name:'Download clip.mov'}).waitFor();
  await status.selectOption('completed');
  await report.getByLabel('Resolution for reporter').fill('Please open your ticket again.');
  await report.getByLabel('I verified the fix').check();
  await submit('Save issue','PATCH');
  await report.getByText('Resolution notice · local inbox').waitFor();
  await page.reload();
  assert.equal(await status.inputValue(),'completed');
  assert.equal(qa.prepare('SELECT count(*) n FROM issue_notices WHERE issue=? AND cc IS NULL').get(id).n,1);
  await (await import('./communications-issues.browser.mjs')).issueNoticesCheck(page,id);
  await page.keyboard.press('Escape');
  await page.waitForURL(url=>url.pathname==='/issues'&&!url.searchParams.has('id'));
  console.log('Staff issue, image and movie attachments, lost upload response, preview, retrieval and one verified closure notice passed');
}
