import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

export async function verificationCheck(page,qa) {
  assert.equal(process.env.Z2_QA,'1');
  const origin='http://localhost:4270',path='/api/admin/verification-preview';
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const field=name=>main.getByLabel(name,{exact:true});
  const shown=name=>main.getByText(name,{exact:true}).waitFor();
  const viewport=page.viewportSize();
  const invariant=()=>['bookings','tickets','receipts'].map(table=>qa.prepare('SELECT count(*) n FROM '+table).get().n);
  const before=invariant();
  const target=await page.goto(origin+'/verification');
  assert.equal(target.headers()['x-z2-qa'],'1');
  const request=data=>({method:'POST',headers:{origin},data});
  assert.equal((await api(page.context(),'/api/verify',request({action:'request-code'}))).status(),503);
  assert.equal((await api(page.context(),path,request({action:'request-code',dataset:'live'}))).status(),403);
  async function scenario(reference) {
    await main.locator('summary').filter({hasText:'Fictional booking'}).click();
    await main.getByRole('combobox',{name:'Fictional booking',exact:true}).selectOption(reference);
    await button('Send code').click();
    const pin=field('Verification code');
    await pin.waitFor();
    // Keep the ephemeral preview value within the page, outside test traces.
    await pin.evaluate(input=>{
      const value=document.querySelector('main form strong')?.textContent;
      if(!/^\d{6}$/.test(value))throw new Error('Expected a fictional challenge');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await button('Verify').click();
    await main.getByRole('heading',{name:reference,exact:true}).waitFor();
    assert.equal(await main.locator('strong').count(),0);
    assert.ok((await page.context().cookies(origin+path)).some(c=>
      c.name.endsWith('-verification') && c.httpOnly && c.secure && c.sameSite==='Strict' && c.path===path));
    assert.ok(!(await page.context().cookies(origin+'/book')).some(c=>c.name.endsWith('-verification')));
  }
  async function cleared() {
    await button('Back').click();
    await button('Send code').waitFor();
    assert.equal(await field('Booking email').inputValue(),'');
    assert.equal(await field('Booking reference').inputValue(),'');
    assert.ok(!(await page.context().cookies(origin+path)).some(c=>c.name.endsWith('-verification')));
  }
  try {
    await page.setViewportSize({width:390,height:844});
    await field('Booking reference').fill('UNKNOWN-REFERENCE');
    await field('Booking email').fill('nobody@example.invalid');
    await button('Send code').click();
    await shown('If those details match a booking, we have requested a code to its saved email address.');
    assert.equal(await main.locator('strong').count(),0);
    await cleared();
    await scenario('PREVIEW-DEPOSIT-CPT');
    await shown('Booking Verified');
    await shown('Ticket Verified');
    await shown('Payment Verified');
    await shown('Balance Outstanding');
    await shown('Balance Due');
    await shown('Admission is subject to your booking terms and entrance checks.');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await main.getByText('Check another ticket',{exact:true}).click();
    await field('Ticket code').fill('PREVIEW-UNRELATED');
    await button('Check ticket').click();
    await shown('Unable to Verify');
    assert.equal(await main.getByText('Ticket Verified',{exact:true}).count(),0);
    await cleared();
    await page.reload();
    await button('Send code').waitFor();
    await scenario('PREVIEW-USED-JHB');
    await shown('Ticket Already Used');
    await shown('This ticket cannot be used again. Contact Box Office.');
    await button('Report a Scam').click();
    await page.waitForURL(origin+'/report-a-scam');
    assert.ok(!(await page.context().cookies(origin+path)).some(c=>c.name.endsWith('-verification')));
    assert.deepEqual(invariant(),before);
  } finally {
    if(viewport)await page.setViewportSize(viewport);
  }
}
