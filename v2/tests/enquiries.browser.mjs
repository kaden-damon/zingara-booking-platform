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
      await button('Joburg').click();
      await page.goto('/book');
      await main.locator('button[aria-pressed="true"]').filter({hasText:'Joburg'}).waitFor();
    }
    const slot=qa.prepare(`SELECT id,date,date(date,'+1 day') alternative FROM shows
      WHERE venue=? AND status=? AND date>date('now','+2 hours') AND buyout=0
      ORDER BY date,time LIMIT 1`).get(group?'johannesburg':'cape-town',group?'active':'sold_out');
    assert.ok(slot,'A future '+kind+' show is required in the QA fixture');
    const alternative=new Date(slot.alternative+'T12:00Z').toLocaleDateString('en-ZA',
      {timeZone:'Africa/Johannesburg',day:'numeric',month:'short',year:'numeric'});
    const day=main.locator('[data-date="'+slot.date+'"]');
    await main.locator('[data-date]').first().waitFor();
    while(!await day.count()&&await button('Next month').isEnabled())await button('Next month').click();
    await day.click();
    await main.locator('[data-show-id="'+slot.id+'"]').click();
    if(group){
      await main.getByLabel('Guests',{exact:true}).fill('21');
      await main.getByRole('button',{name:/Private Booths/}).click();
      await button('Continue').click();
      await main.getByLabel('Company').fill('Autumn Studio');
      await main.getByLabel(/Request a call/).check();
      await main.getByLabel('Alternative Event Date',{exact:true}).fill(slot.alternative);
      await main.getByRole('combobox',{name:'Occasion / Purpose',exact:true}).selectOption('Other');
      await main.getByLabel('Other Description',{exact:true}).fill('Autumn awards');
      await main.getByText('Dietary requirements',{exact:true}).click();
      await main.getByLabel('Vegan',{exact:true}).check();
      await main.getByLabel('Vegan quantity').fill('3');
      await main.getByText('Corporate Add-Ons',{exact:true}).click();
      await main.getByLabel('VIP Bar').check();
      await main.getByLabel(/Pre-authorised Bar Tab/).selectOption('R500 pp');
      await main.getByLabel(/I confirm this booking request is for: Joburg/).check();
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
      await main.getByText(alternative).waitFor();
    }
    await main.getByRole('checkbox').check();
    const promoted=!group&&qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='enquiry_cases'").get()&&
      qa.prepare(`SELECT o.ref FROM guest_orders o JOIN enquiry_cases c ON c.ref=o.ref
        WHERE o.actor='owner' AND o.duplicate IS NOT NULL AND o.booking_id IS NULL AND c.status='promoted'
          AND json_extract(o.summary,'$.showId')=? AND json_extract(o.enquiry,'$.customer.email')='waitlist@example.invalid'`).get(slot.id);
    const placing=page.waitForResponse(r=>r.url().endsWith('/api/book'));
    await button('Send request').click();
    const result=await (await placing).json();
    assert.equal(result.kind,kind);
    await main.getByRole('heading',{name:/request received|enquiry received/i}).waitFor();
    await page.goto('/enquiries?kind='+kind+'&show='+result.showId+'&venue='+result.venue+'&q='+result.ref);
    await main.getByText(result.ref,{exact:true}).click();
    await main.getByText(kind+'@example.invalid',{exact:true}).waitFor();
    if(group){
      assert.equal(result.corporate.alternativeDate,slot.alternative);
      assert.equal(result.corporate.occasion,'Other');
      assert.equal(result.corporate.otherOccasion,'Autumn awards');
      await main.getByText('Autumn awards',{exact:true}).waitFor();
      await main.getByText(alternative).waitFor();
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
    if(promoted){
      assert.equal(result.ref,promoted.ref);
      assert.equal(qa.prepare("SELECT COUNT(*) n FROM enquiry_actions WHERE ref=? AND action='promote'").get(result.ref).n,1);
    }else await save(group?'contact':'promote',note);
    await page.reload();
    await main.getByText(result.ref,{exact:true}).click();
    await main.getByText(note,{exact:true}).waitFor();
    if(group)await verify(result.ref,slot.alternative);
    else{
      const print=await api(page.context(),'/api/enquiries?kind=waitlist&status=promoted&q='+result.ref);
      assert.equal(print.status(),200);
      assert.ok((await print.text()).includes(result.ref));
    }
  }
  assert.equal(qa.prepare('SELECT count(*) n FROM receipts').get().n,initial);
}
