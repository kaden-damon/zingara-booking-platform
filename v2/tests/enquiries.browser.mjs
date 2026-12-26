import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';
import {withCorporateNotice} from './staff-notices.browser.mjs';
export async function enquiryCheck(page,qa){
  return withCorporateNotice(page,qa,verify=>checkJourney(page,qa,verify));
}
async function checkJourney(page,qa,verify){
  const main=page.getByRole('main');
  const button=name=>main.getByRole('button',{name,exact:true});
  const initial=qa.prepare('SELECT count(*) n FROM receipts').get().n;
  for(const kind of ['corporate','waitlist']){
    const group=kind==='corporate';
    await page.goto('/book?expectedLocation=cpt&location=joburg');
    await main.locator('button[aria-pressed="true"]').filter({hasText:'Cape Town'}).waitFor();
    if(group) {
      await button('Johannesburg').click();
      await page.goto('/book');
      await main.locator('button[aria-pressed="true"]').filter({hasText:'Johannesburg'}).waitFor();
    }
    await main.locator('[data-date="'+(group?'2026-12-27':'2026-12-29')+'"]').click();
    await main.locator('[data-show-id="'+(group?180:183)+'"]').click();
    if(group){
      await main.getByLabel('Guests',{exact:true}).fill('21');
      await main.getByRole('button',{name:/Private Booths/}).click();
      await button('Continue').click();
      await main.getByLabel('Company').fill('Autumn Studio');
      await main.getByLabel(/Request a call/).check();
      await main.getByLabel('Alternative Event Date',{exact:true}).fill('2026-12-30');
      await main.getByRole('combobox',{name:'Occasion / Purpose',exact:true}).selectOption('Other');
      await main.getByLabel('Other Description',{exact:true}).fill('Autumn awards');
      await main.getByText('Dietary requirements',{exact:true}).click();
      await main.getByLabel('Vegan',{exact:true}).check();
      await main.getByLabel('Vegan quantity').fill('3');
      await main.getByText('Corporate Add-Ons',{exact:true}).click();
      await main.getByLabel('VIP Bar').check();
      await main.getByLabel(/Pre-authorised Bar Tab/).selectOption('R500 pp');
      await main.getByLabel(/I confirm this booking request is for: Johannesburg/).check();
      await main.getByText('Full payment is required upfront to confirm the booking.').waitFor();
      await main.getByLabel(/Dietary needs/).fill('Vegetarian options');
    }
    await main.getByLabel('First name').fill('Alex');
    await main.getByLabel('Last name').fill('Guest');
    await main.getByLabel('Email address').fill(kind+'@example.invalid');
    await main.getByLabel('Mobile number').fill('+27 82 123 4567');
    await main.getByRole('checkbox').last().check();
    await button('Review request').click();
    await button('Send request').waitFor();
    if(group){
      await main.getByText('Autumn awards').waitFor();
      await main.getByText(/30 Dec(?:ember)? 2026/).waitFor();
    }
    await main.getByRole('checkbox').check();
    const placing=page.waitForResponse(r=>r.url().endsWith('/api/book'));
    await button('Send request').click();
    const result=await (await placing).json();
    assert.equal(result.kind,kind);
    await main.getByRole('heading',{name:/request received|enquiry received/i}).waitFor();
    await page.goto('/enquiries?kind='+kind+'&show='+result.showId+'&venue='+result.venue+'&q='+result.ref);
    await main.getByText(result.ref,{exact:true}).click();
    await main.getByText(kind+'@example.invalid',{exact:true}).waitFor();
    if(group){
      assert.equal(result.corporate.alternativeDate,'2026-12-30');
      assert.equal(result.corporate.occasion,'Other');
      assert.equal(result.corporate.otherOccasion,'Autumn awards');
      await main.getByText('Autumn awards',{exact:true}).waitFor();
      await main.getByText(/30 Dec(?:ember)? 2026/).waitFor();
      await main.getByText('Vegetarian options').waitFor();
      await main.getByText('Vegan: 3').waitFor();
      await main.getByText('VIP Bar',{exact:true}).waitFor();
      await main.getByText(/R500 pp · .*10\s?500[.,]00 total/).waitFor();
    }
    const save=async (value,note)=>{
      const action=main.getByRole('combobox',{name:'Enquiry action',exact:true});
      await action.selectOption(value);
      await main.getByRole('textbox',{name:'Internal note',exact:true}).fill(note);
      const done=page.waitForResponse(r=>r.url().endsWith('/api/enquiries')&&r.request().method()==='POST');
      await button('Save enquiry').click();
      assert.equal((await done).status(),200);
      await main.getByText(note,{exact:true}).waitFor();
    };
    const note=group?'Call back after the menu review.':'Guest informed about public availability.';
    await save(group?'contact':'promote',note);
    await page.reload();
    await main.getByText(result.ref,{exact:true}).click();
    await main.getByText(note,{exact:true}).waitFor();
    if(group)await verify(result.ref);
    else{
      const print=await api(page.context(),'/api/enquiries?kind=waitlist&status=promoted&q='+result.ref);
      assert.equal(print.status(),200);
      assert.ok((await print.text()).includes(result.ref));
    }
  }
  assert.equal(qa.prepare('SELECT count(*) n FROM receipts').get().n,initial);
}
