import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

export async function navigationCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const host='http://localhost:4270';
  const button=name=>page.getByRole('button',{name,exact:true});
  const search=page.getByRole('combobox',{name:'Search destinations and actions'});
  const sizes=page.viewportSize();
  const visit=async path=>{
    const reply=await page.goto(path);
    assert.equal(reply.headers()['x-z2-qa'],'1');
    await page.locator('main h1').first().waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
  };
  const unsigned=await page.context().browser().newContext();
  try{
    const anonymous=await api(unsigned,'/api/communications/notifications?staff=1');
    assert.equal(anonymous.status(),401);
  }finally{await unsigned.close()}
  await visit('/');
  await button('Box Office').click();
  await page.keyboard.press('Escape');
  assert.equal(await button('Box Office').getAttribute('aria-expanded'),'false');
  await page.keyboard.press('Control+k');
  await search.fill('Financials');
  await page.keyboard.press('ArrowDown');
  assert.equal(await search.getAttribute('aria-activedescendant'),'cmd-1');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.waitForURL(host+'/reports/financial');
  const feed=page.waitForResponse(r=>r.url().includes('/api/communications/notifications?staff=1'));
  await button('Notifications').click();
  const response=await feed;
  assert.equal(response.status(),200);
  const data=await response.json();
  assert.ok(data.operational&&data.resolutions&&data.items.length<=8);
  assert.ok(data.items.every(item=>!('body' in item||'recipient' in item||'cc' in item)&&new URL(item.href,host).origin===host));
  await page.getByRole('dialog').getByRole('link',{name:/Operational notices/}).waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:360,height:800});
  await visit('/book');
  await button('Navigation').click();
  const menu=page.getByRole('dialog');
  await menu.getByRole('link',{name:'My bookings',exact:true}).waitFor();
  assert.equal(await menu.getByText('Box Office',{exact:true}).count(),0);
  await page.keyboard.press('Escape');
  await button('Quick search').click();
  await search.fill('New booking');
  assert.equal(await page.getByRole('option',{name:'New booking',exact:true}).count(),0);
  await page.keyboard.press('Escape');
  const personal=await api(page.context(),'/api/communications/notifications?staff=0');
  const guest=await personal.json();
  assert.ok(!guest.operational&&!guest.resolutions&&guest.items.every(item=>item.href.startsWith('/communications?mine=1&')));
  await page.setViewportSize(sizes);
  await visit('/');
  console.log('Keyboard commands, scoped notification summaries, guest navigation and narrow layout passed');
}
