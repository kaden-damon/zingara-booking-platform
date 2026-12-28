// Isolated QA only. Walk the complete rendered menu and the dependent views
// that require a fixture, record, or explicit permission before dispatch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {api} from './qa-browser.mjs';

export async function workspaceCheck(page,qa,observe=async()=>{}){
  assert.equal(process.env.Z2_QA,'1');
  assert.equal(fs.existsSync('.state/isolated-qa'),true);
  const host='http://localhost:4270';
  const pages=new Set(fs.readdirSync('app',{recursive:true}).filter(path=>path.endsWith('page.tsx')).map(path=>'/'+path.replace(/\/?page\.tsx$/,'')));
  const seen=new Set(),failures=[],controls=new Map(),links=new Set();
  const nav=page.getByRole('navigation',{name:'Main'});
  const button=name=>nav.getByRole('button',{name,exact:true});
  const main=page.getByRole('main');
  async function visit(path){
    const res=await page.goto(path);
    assert.equal(res.headers()['x-z2-qa'],'1');
    assert.ok(res.ok(),path+' returned '+res.status());
  }
  async function inspect(target,key){
    const url=new URL(target,host);
    await page.waitForURL(actual=>actual.pathname===url.pathname&&actual.search===url.search&&actual.hash===url.hash,{timeout:5000});
    await main.getByText('Loading…',{exact:true}).first().waitFor({state:'hidden'});
    await main.locator('h1,h2,[role=alert]').first().waitFor({state:'attached',timeout:3000});
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await main.getByText('We couldn’t open this page.').count(),0);
    // Wait for the streamed shell before measuring drawers or active links.
    if(!['/login','/terms'].includes(url.pathname))await nav.waitFor({state:'visible'});
    const audit=()=>page.evaluate(async()=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1&&a.playState==='running'&&a.effect.getTiming().duration<400).map(a=>a.finished.catch(()=>{})));
      const elements=[...document.querySelectorAll('main a,main button,main input:not([type=hidden]),main select,main textarea,main summary,main [role=tab],main form,main dialog')];
      const visible=elements.filter(el=>el.checkVisibility({visibilityProperty:true})&&el.getClientRects().length);
      const problems=[];
      for(const el of visible){
        const rect=el.getBoundingClientRect();
        const label=el.getAttribute('aria-label')||el.getAttribute('title')||el.textContent?.trim()||el.labels?.[0]?.textContent?.trim()||el.getAttribute('aria-labelledby');
        if(!label&&!el.matches('form,dialog,input[type=hidden],[aria-hidden=true]'))problems.push(el.tagName+' unnamed '+el.outerHTML.slice(0,115));
        if(rect.width>0&&(rect.right>innerWidth+1||rect.left< -1)&&!el.closest('table,[role=region]'))problems.push(el.tagName+' outside '+(el.name||el.type||''));
        if(el.matches('button,summary')&&el.clientWidth&&el.scrollWidth>el.clientWidth+4)problems.push(el.tagName+' tight '+(el.name||el.type||''));
      }
      const ids=[...document.querySelectorAll('[id]')].map(n=>n.id);
      return {links:[...document.querySelectorAll('main a[href],main form[action]')].map(el=>el.href||el.action),
        total:elements.length,visible:visible.length,overflow:document.documentElement.scrollWidth-innerWidth,
        duplicates:ids.filter((id,i)=>id&&ids.indexOf(id)!==i),problems:[...new Set(problems)]};
    });
    const info=await audit();
    for(const link of info.links){
      const dest=new URL(link,host);
      if(dest.origin!==host||dest.pathname.startsWith('/api/'))continue;
      links.add(dest.pathname);
      if(!pages.has(dest.pathname))failures.push(key+' link '+dest.pathname);
    }
    if(info.overflow||info.duplicates.length||info.problems.length)console.log('REVIEW',key,info.overflow,info.duplicates,info.problems);
    assert.equal(info.overflow,0);
    assert.deepEqual(info.duplicates,[]);
    assert.deepEqual(info.problems,[]);
    if(url.hash)await main.locator(url.hash).waitFor({state:'visible'});
    if(['/login','/terms'].includes(url.pathname))assert.equal(await nav.count(),0);
    else{
      const active=nav.locator('a[aria-current=page]');
      await active.first().waitFor({state:'visible',timeout:2500});
      assert.equal(await active.count(),1);
      const expected=url.pathname==='/settings'?url.hash||'#windows':url.pathname;
      const actual=new URL(await active.getAttribute('href'),host);
      if(url.pathname==='/settings')assert.equal(actual.hash,expected);
      else if(!['/book/quotation','/book/balance','/arrivals/manifest','/bookings/new'].includes(expected))assert.equal(actual.pathname,expected);
    }
    seen.add(url.pathname);controls.set(key,info.total);
    await observe(key);
    await page.setViewportSize({width:375,height:844});
    try{
      await page.evaluate(()=>{
        for(const node of document.querySelectorAll('main details'))node.open=true;
        for(const button of document.querySelectorAll('main .filter-panel>button[aria-expanded=false]'))button.click();
      });
      const narrow=await audit();
      if(narrow.overflow||narrow.problems.length)console.log('MOBILE',key,narrow.overflow,narrow.problems);
      assert.equal(narrow.overflow,0);
      assert.deepEqual(narrow.problems,[]);
    }finally{await page.setViewportSize({width:1366,height:900})}
  }
  async function check(path,action){
    const key=path.replace(/^\//,'').replace(/\//g,'_').split('?')[0]||'home';
    const name=path.includes('?')?'variant-'+controls.size+'-'+key:key;
    try{await action();await inspect(path,name)}
    catch(error){failures.push(name+' '+error.message.slice(0,135));console.log('FAIL',failures.at(-1))}
  }
  await page.setViewportSize({width:1366,height:900});
  await visit('/');
  assert.equal((await api(page.context(),'/api/communications/notifications?staff=1')).status(),200);
  const hrefs=async()=>nav.locator('a[href]').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')));
  const follow=async path=>nav.locator('a[href="'+path+'"]').click({timeout:2800});
  await button('Reports').waitFor();
  const roots=await hrefs();
  const groups=await nav.locator('button[data-group]').evaluateAll(nodes=>nodes.map(el=>el.dataset.group));
  assert.deepEqual(groups,['Reports','Finance','Communications','Platform','Settings']);
  for(const group of groups){
    await visit('/');
    await button(group).click();
    await button('All workspaces').waitFor();
    const paths=await hrefs();
    for(const path of paths.filter(p=>!roots.includes(p))){
      await check(path,async()=>{
        if(!await nav.locator('a[href="'+path+'"]').count()){
          await visit('/');await button(group).click();
        }
        await follow(path);
      });
    }
    console.log('Sidebar',group,paths.length-1);
  }
  for(const path of roots){
    await check(path,async()=>{await visit('/');await follow(path)});
  }
  await visit('/book');
  await nav.getByRole('link',{name:'My bookings',exact:true}).waitFor();
  for(const path of await hrefs()){
    await check(path,async()=>{await visit('/book');await follow(path)});
  }
  const ref=qa.prepare("SELECT ref FROM bookings WHERE source='online' AND imported=0 ORDER BY id DESC LIMIT 1").get()?.ref;
  const balance=qa.prepare("SELECT id FROM balance_links ORDER BY rowid DESC LIMIT 1").get();
  const quote=qa.prepare('SELECT ref,version FROM quote_versions ORDER BY rowid DESC LIMIT 1').get();
  for(const path of ['/login?reauth=1','/terms?full=1','/arrivals/manifest?show=196','/arrivals/manifest?kind=floor&show=196','/bookings/new','/customers?id=new',
    '/customers?tab=companies','/customers?tab=companies&id=new','/book?policy=all','/communications?mine=1','/book?mine=1',
    '/book?ref='+ref,'/payments?ref='+ref,'/bookings?selected='+ref,'/book/balance?link='+balance.id,'/book/quotation?ref='+quote.ref+'&version='+quote.version]){
    await check(path,()=>visit(path));
  }
  const missing=[...pages].filter(path=>!seen.has(path));
  console.log('Workspace',seen.size,'routes',controls.size,'states',links.size,'linked paths',Array.from(controls.values()).reduce((a,b)=>a+b,0),'rendered control instances','missing',missing);
  assert.deepEqual(failures,[]);
  assert.deepEqual(missing,[]);
}
