import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {api} from './qa-browser.mjs';

export async function reviewsCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const go=async path=>{
    const result=await page.goto(path,{waitUntil:'networkidle'});
    assert.equal(result.headers()['x-z2-qa'],'1');
    assert.equal(result.status(),200);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  };
  const main=page.getByRole('main');
  const press=async name=>main.getByRole('button',{name,exact:true}).click();
  const endpoint='/api/communications/reviews';
  async function save(name){
    const status=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(endpoint));
    await press(name);assert.equal((await status).status(),200);
  }
  await go('/communications');
  await main.getByRole('link',{name:'Notification settings',exact:true}).click();
  await main.getByRole('button',{name:'Guest notification schedule'}).click();
  const preview=page.waitForResponse(r=>r.url().endsWith('/api/communications')&&r.request().method()==='POST');
  await press('Preview batch');
  const response=await preview;
  assert.equal(response.status(),200);
  const scheduled=await response.json();
  assert.deepEqual(scheduled.workflows.map(row=>row.topic),['pre-show','post-show-review']);
  assert.doesNotMatch(JSON.stringify(scheduled),/ZNG-|@|invitation=/);
  await main.getByText(/Checked at .* SAST/).waitFor();
  const forged=await api(page.context(),'/api/communications',{method:'POST',headers:{origin:'http://localhost:4270'},
    data:{action:'dry-run',now:0}});
  assert.equal(forged.status(),400);
  const reviewRule=scheduled.workflows[1];
  assert.equal(reviewRule.enabled,false);
  const original=String(reviewRule.timingOffsetDays);
  const timing=main.getByRole('combobox',{name:'Days after show',exact:true});
  await page.keyboard.press('Escape');
  const settings=main.getByRole('button',{name:'Guest notifications',exact:true});
  await settings.click();
  assert.equal(await timing.inputValue(),original);
  const outside=await api(page.context(),'/api/communications',{method:'POST',headers:{origin:'http://localhost:4270'},
    data:{action:'configure',topic:reviewRule.topic,revision:reviewRule.revision,enabled:false,timingOffsetDays:8}});
  assert.equal(outside.status(),400);
  for(const delay of [original==='7'?'2':'7',original]){
    await timing.selectOption(delay);
    const [saved]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/api/communications')&&r.request().method()==='POST'),press('Save timing'),
    ]);
    assert.equal(saved.status(),200);
    assert.equal(saved.request().postDataJSON().enabled,false);
    await go('/communications?preferences=1');
    await settings.click();
    assert.equal(await timing.inputValue(),delay);
    await main.getByRole('button',{name:'Review invitations',pressed:false,exact:true}).waitFor();
    await main.getByText('Off · '+Number(delay)*24+' hours after show start · 24-hour window',{exact:true}).waitFor();
  }
  const path='/communications/reviews';
  await go(path);
  const ref=execFileSync(process.execPath,['--import','tsx','tests/communications-seed.ts'],{encoding:'utf8'}).trim();
  assert.match(ref,/^ZNG-[A-Z0-9]+$/);
  await go('/communications/compose');
  const field=name=>main.getByLabel(name,{exact:true});
  const compose=async name=>{
    const done=page.waitForResponse(r=>r.url().endsWith('/api/communications/compose')&&r.request().method()==='POST');
    await press(name);
    const response=await done;assert.equal(response.status(),200);
    return response.json();
  };
  await main.getByRole('combobox',{name:'Message type',exact:true}).selectOption('template');
  await field('Template name').fill('Example '+ref);
  await field('Subject').fill('Guest update · {{bookingRef}}');
  await field('Message').fill('Hello {{customerName}}, the show starts at {{showTime}}.');
  await compose('Save custom template');
  await go('/communications/compose');
  await main.getByRole('combobox',{name:'Template version',exact:true}).selectOption('Example '+ref+'#1');
  await field('Booking reference').fill(ref);
  const checked=await compose('Preview message');
  const expected=['Hello Lake Guest, the show starts at 18:00.','','AGE RESTRICTION',
    'No children under 13 will be admitted. Guests aged 13–18 require parental guidance.',
    'The Royal Countess is an adult-oriented dinner show and may include strong language, sexual innuendo and mature themes.'];
  assert.equal(checked.message,expected.join('\n'));
  const filed=await compose('File in guest inbox');
  assert.equal(filed.reason,null);
  await go('/communications?mine=1&topic=custom-message&q='+ref);
  await field('Message search').fill('the show starts');
  await press('Search');
  await main.getByRole('link',{name:'Open',exact:true}).click();
  for(const line of expected.filter(Boolean))await main.getByText(line,{exact:true}).waitFor();
  for(const kind of ['ticket-resend','confirmation-resend']){
    await go('/communications/compose');
    await main.getByRole('combobox',{name:'Message type',exact:true}).selectOption(kind);
    await field('Booking reference').fill(ref);
    assert.equal(await field('Message').count(),0);
    const notice=await compose('Preview message');
    assert.equal(notice.subject,'Your Zingara Ticket · '+ref);
    assert.equal(notice.message.includes('Guest information: Ticket 1 of 2'),kind==='ticket-resend');
    assert.ok(notice.message.includes('Open live ticket: http://localhost:4270/book?ref='+ref));
    const record=await compose('File in guest inbox');
    assert.equal(record.reason,null);
    const history=main.getByRole('link',{name:'History',exact:true});
    await history.waitFor();
    assert.equal(await history.getAttribute('href'),'/communications?topic='+kind+'&q='+ref);
    await go('/communications?mine=1&topic='+kind+'&q='+ref);
    await main.getByRole('link',{name:'Open',exact:true}).click();
    const ticket=main.getByRole('link',{name:/Open live ticket/});
    await ticket.waitFor();
    assert.equal(await ticket.getAttribute('href'),'/book?ref='+ref);
  }
  await go(path);
  await main.getByText('Invite a guest',{exact:true}).click();
  await main.getByLabel('Completed booking reference').fill(ref);
  await save('Create invitation');
  await main.getByText('Invitation filed',{exact:true}).waitFor();
  await checkReviewNotices(page,go,async()=>{
  await go('/communications?mine=1&topic=post-show-review&q='+ref);
  await main.getByRole('link',{name:'Open',exact:true}).click();
  await main.getByRole('link',{name:/RATE YOUR EXPERIENCE/}).click();
  await main.getByRole('heading',{name:'Share your experience'}).waitFor();
  for(const name of ['Your rating','Food','Value','Service','Ambience']){
    await main.getByRole('combobox',{name,exact:true}).selectOption(name==='Your rating'?'3':'5');
  }
  await main.getByLabel('Your review',{exact:true}).fill('The show was wonderful. Service was slow during dinner.');
  await main.getByLabel('Keep my review private').check();
  await main.getByLabel(/Would you like a member/).selectOption('yes');
  await press('Submit review');await press('Edit Rating');await press('Submit review');await save('Yes, Submit');
  await main.getByRole('heading',{name:'Thank you. Your review has been received.'}).waitFor();
  await page.reload();
  await main.getByText('Your review is now with the Zingara team.').waitFor();
  });
  const admin=path+'?contact=contact_requested&privacy=private&q='+ref;
  await go(admin);
  await main.getByRole('link',{name:new RegExp('^'+ref+' · ')}).click();
  const action=main.getByLabel('Review action');
  assert.equal(await action.locator('option[value="publish"]').count(),0);
  await action.selectOption('publish_anonymous');
  await save('Save action');
  await go(path+'?status=published&q='+ref);
  await main.getByRole('link',{name:new RegExp('^'+ref+' · ')}).click();
  await main.getByLabel('Reply to guest').fill('Thank you for telling us about dinner.');
  await save('File reply in guest inbox');
  await go('/communications?mine=1&topic=review-reply&q='+ref);
  await main.getByRole('link',{name:'Open',exact:true}).click();
  await main.getByText(/Thank you for telling us about dinner\./).first().waitFor();
  await go(path+'/report?month=2025-03&venue=cape-town&stars=3');
  const pending=page.waitForEvent('download');
  await main.getByRole('link',{name:'Download PDF'}).click();
  const file=await pending;
  assert.equal(readFileSync(await file.path()).subarray(0,4).toString(),'%PDF');
  await file.delete();
  const feed=await api(page.context(),endpoint);
  assert.equal(feed.status(),200);
  const payload=await feed.json();
  assert.ok(payload.reviews.some(r=>r.displayName==='Anonymous'&&r.rating===3));
  assert.ok(!JSON.stringify(payload).includes(ref));
  console.log('Review invitation, guest confirmation, anonymous moderation, reply, local feed and filtered PDF passed.');
}

async function checkReviewNotices(page,go,submit){
  const main=page.getByRole('main'),path='/communications/reviews/notifications';
  const alert='New Review Alerts',daily='Daily Review Summary';
  const workflow=name=>main.getByRole('checkbox',{name:'Enable '+name,exact:true});
  const subscription=main.getByRole('switch',{name:daily,exact:true});
  async function save(button){
    const [reply]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/communications/staff')&&r.request().method()==='POST'),button.click()]);
    assert.equal(reply.status(),200);
    await go(path);
  }
  async function recipient(name,copy){
    const summary=main.getByRole('button',{name:name+' · Cape Town',exact:true});
    await summary.click();
    const form=main.getByRole('dialog',{name:name+' · Cape Town',exact:true});
    const owner=form.getByRole('combobox',{name:'Owner',exact:true});
    if(await owner.inputValue()===copy){await page.keyboard.press('Escape');return;}
    await owner.selectOption(copy);
    await save(form.getByRole('button',{name:'Save recipients'}));
  }
  async function inspect(name){
    if(!await workflow(name).count()){
      if(await main.getByRole('dialog').count())await page.keyboard.press('Escape');
      await main.getByRole('button',{name,exact:true}).click();
    }
    return workflow(name);
  }
  async function enable(name,on){
    const flag=await inspect(name);
    if(await flag.isChecked()===on){await page.keyboard.press('Escape');return}
    await flag.setChecked(on);
    await save(main.getByRole('button',{name:'Save '+name,exact:true}));
    assert.equal(await (await inspect(name)).isChecked(),on);
    await page.keyboard.press('Escape');
  }
  await go(path);
  assert.equal(await (await inspect(alert)).isChecked(),false);
  assert.equal(await (await inspect(daily)).isChecked(),false);
  await page.keyboard.press('Escape');
  assert.equal(await subscription.getAttribute('aria-checked'),'false');
  try{
    await save(subscription);
    assert.equal(await subscription.getAttribute('aria-checked'),'true');
    await recipient(daily,'to');
    await enable(daily,true);
    await inspect(daily);
    assert.equal(await main.getByLabel('Summary time (SAST)').inputValue(),'08:00');
    await enable(daily,false);
    await recipient(alert,'to');
    await enable(alert,true);
    await submit();
    await go(path);
    const card=main.getByRole('article').filter({hasText:'Anonymous just submitted a 3 star private review'}).first();
    await card.getByText(/Guest requested contact/).waitFor();
    assert.doesNotMatch(await card.innerText(),/Lake Guest|Service was slow|@example/);
    await card.getByRole('link',{name:'View review'}).click();
    await main.getByLabel('Review action').waitFor();
  }finally{
    await go(path);
    await enable(alert,false);
    await enable(daily,false);
    await recipient(alert,'');
    await recipient(daily,'');
    if(await subscription.getAttribute('aria-checked')==='true')await save(subscription);
  }
  console.log('Local review notifications, opt-in, protected guest handoff and restoration passed');
}
