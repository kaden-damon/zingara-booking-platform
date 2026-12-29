import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';

// Run inside the dedicated QA copy with preview.browser.mjs tent guest.
// Use the ordinary Guest controls as the pricing and eligibility reference.
export async function tentCheck(page){
  assert.ok(existsSync('.state/isolated-qa'));
  assert.equal(process.env.Z2_QA,'1');
  const main=page.getByRole('main');
  const action=name=>main.getByRole('button',{name,exact:true});
  const seats=main.getByLabel('Guests',{exact:true});
  const zone=id=>main.locator('button:has([data-zone="'+id+'"])');
  const entry=action('Enter the Tent');
  const frame='dialog iframe[title="Enter the Tent"]';
  const viewer=page.frameLocator(frame);
  const field=id=>viewer.locator('#'+id);
  const shot=async name=>{
    if(process.env.Z2_CAPTURE==='1')
      await page.screenshot({path:'../local-evidence/qa-tent-'+name+'.png'});
  };
  const closed=()=>page.locator(frame).waitFor({state:'hidden'});
  const original=page.viewportSize();
  const compact=text=>text.replace(/\s/g,'');
  async function calendar(venue){
    const response=await page.goto('/book?venue='+venue);
    assert.equal(response.headers()['x-z2-qa'],'1');
    await main.locator('[data-date]').first().waitFor();
    assert.equal(await page.locator(frame).count(),0);
  }
  async function show(day,id){
    const date=main.locator('[data-date="2027-01-'+day+'"]');
    if(!await date.count())await action('Next month').click();
    await date.click();
    await main.locator('[data-show-id="'+id+'"]').click();
    await entry.waitFor();
  }
  async function open(){
    const choices=await main.locator('button:has([data-zone])').evaluateAll(buttons=>buttons.map(b=>({
      id:b.querySelector('[data-zone]').dataset.zone,
      name:b.querySelector('[data-zone]').textContent,
      availability:b.querySelector('[data-availability]').textContent,
      price:b.lastElementChild.textContent,
      disabled:b.disabled,
    })));
    assert.equal(choices.length,4);
    await entry.click();
    await page.locator(frame).waitFor();
    assert.equal(await page.locator(frame).getAttribute('src'),'/tent/index.html');
    await viewer.locator('body.flat, #scene[data-moving=false]').waitFor({timeout:20000});
    await page.locator('dialog [role=status]').waitFor({state:'hidden'});
    assert.equal(await field('zones').locator('button').count(),4);
    return Object.fromEntries(choices.map(choice=>[choice.id,choice]));
  }
  async function card(offer){
    if(await field('detail').isVisible())await field('back').click();
    await field(offer.id).click();
    await viewer.locator('#card:not(.turning)').waitFor();
    assert.equal(await field('title').textContent(),offer.name);
    assert.equal(compact(await field('price').textContent()),compact(offer.price));
    assert.equal(await field('availability').textContent(),offer.availability);
    assert.equal(await field('choose').isDisabled(),offer.disabled);
    assert.doesNotMatch(await field('card').innerText(),/demo|illustrative/i);
    assert.ok(await field('choose').evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;
    }),'Card action must fit inside the viewer');
  }
  await calendar('cape-town');
  // The anonymous 26 December snapshot has sold-out December shows.
  const waitlist=main.locator('[data-show-id]:has([data-waitlist=true])').first();
  if(await waitlist.isVisible()){
    await waitlist.click();
    await main.getByRole('heading',{name:'Join the waitlist'}).waitFor();
    assert.equal(await entry.count(),0);
    await action('Back').click();
  }
  // Show 194 already exceeds its qualifying pair quota on a fresh copy.
  await show('06',194);
  await main.getByText(/Bookings for two are full/).waitFor();
  const restricted=await open();
  assert.ok(Object.values(restricted).every(o=>o.disabled));
  await card(restricted['middle-ring']);
  await shot('pair-limit');
  await field('returnSeats').click();
  await closed();
  assert.equal(await seats.inputValue(),'2');
  await action('Back').click();
  await show('07',196);
  await seats.fill('3');
  await zone('middle-ring').click();
  await shot('seats');
  await open();
  await page.goBack();
  await closed();
  assert.equal(await seats.inputValue(),'3');
  assert.equal(await zone('middle-ring').getAttribute('aria-pressed'),'true');
  const offers=await open();
  const golden=offers['golden-circle'];
  assert.equal(golden.disabled,false);
  assert.equal(offers['royal-booths'].disabled,true);
  assert.equal(offers['royal-balcony'].disabled,true);
  // A stale response, even from the current iframe, must leave Seats untouched.
  await field('returnSeats').evaluate(()=>{
    parent.postMessage({channel:'zingara.tent.v1',type:'select',session:'expired',zone:'golden-circle'},location.origin);
  });
  await shot('overview');
  for(const offer of Object.values(offers))await card(offer);
  await shot('capacity');
  await field('returnSeats').click();
  await closed();
  assert.equal(await seats.inputValue(),'3');
  assert.equal(await zone('middle-ring').getAttribute('aria-pressed'),'true');
  await action('Continue').click();
  await main.getByLabel('First name').fill('Pat');
  await action('Back').click();
  await open();
  await card(golden);
  const note=await field('note').textContent();
  assert.match(note,/Cape Town/);
  assert.match(note,/18:00/);
  assert.match(note,/3 guests/);
  if(await field('scene').isVisible()){
    await field('guest').click();
    await viewer.locator('#guest[aria-pressed=true]').waitFor();
    await viewer.locator('#scene[data-moving=false]').waitFor({timeout:20000});
  }
  await shot('guest');
  await field('choose').click();
  await closed();
  assert.equal(await main.getByLabel('First name').inputValue(),'Pat');
  await main.getByText('3 · Golden Circle',{exact:true}).waitFor();
  await main.getByLabel('Last name').fill('Guest');
  await main.getByLabel('Email address').fill('pat@example.invalid');
  await main.getByLabel('Mobile number').fill('+27 82 123 4567');
  await main.getByRole('checkbox').check();
  const reviewed=page.waitForResponse(r=>r.url().endsWith('/api/book')&&r.request().method()==='POST');
  await action('Review booking').click();
  const response=await reviewed;
  assert.equal(response.status(),200);
  const {summary,qa}=await response.json();
  assert.equal(qa,true);
  assert.deepEqual([summary.showId,summary.venue,summary.date,summary.guests,summary.section],
    [196,'cape-town','2027-01-07',3,golden.name]);
  assert.equal(summary.total,summary.price*3);
  assert.equal(compact(golden.price),compact(new Intl.NumberFormat('en-ZA',
    {style:'currency',currency:'ZAR',minimumFractionDigits:2}).format(summary.price/100)));
  await main.getByRole('heading',{name:'Review and pay'}).waitFor();
  await action('Back').click();
  await main.getByLabel('First name').waitFor();
  await action('Back').click();
  assert.equal(await zone(golden.id).getAttribute('aria-pressed'),'true');
  await zone('middle-ring').click();
  await action('Continue').click();
  await main.getByText('3 · Middle Ring',{exact:true}).waitFor();
  assert.equal(await main.getByLabel('First name').inputValue(),'Pat');

  await page.emulateMedia({reducedMotion:'reduce'});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  await page.setViewportSize({width:820,height:1180});
  await calendar('johannesburg');
  await show('07',195);
  const joburg=await open();
  await card(joburg['middle-ring']);
  assert.match(await field('note').textContent(),/Joburg/);
  await shot('tablet');
  await page.setViewportSize({width:390,height:844});
  await card(joburg['golden-circle']);
  await shot('mobile');
  const webgl=await field('scene').isVisible();
  if(webgl)await field('scene').dispatchEvent('webglcontextlost');
  await field('plan').waitFor();
  await card(joburg['middle-ring']);
  await shot('fallback');
  const {x,y,width,height}=await field('choose').boundingBox();
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width/2,y:y+height/2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await closed();
  await main.getByText('2 · Middle Ring',{exact:true}).waitFor();
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await cdp.detach();
  await page.setViewportSize(original);
  await page.emulateMedia({reducedMotion:null});
  console.log('Tent → Guest review, cancellation, conventional re-selection, both venues, four offers, pair quota, capacity, tablet and phone widths passed. Rendering:',webgl?'WebGL and context-loss fallback':'fallback only');
}
