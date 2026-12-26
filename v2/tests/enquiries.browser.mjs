import assert from 'node:assert/strict';
export async function enquiryCheck(page,qa){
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
      await main.getByLabel(/Dietary needs/).fill('Vegetarian options');
    }
    await main.getByLabel('First name').fill('Alex');
    await main.getByLabel('Last name').fill('Guest');
    await main.getByLabel('Email address').fill(kind+'@example.invalid');
    await main.getByLabel('Mobile number').fill('+27 82 123 4567');
    await main.getByRole('checkbox').last().check();
    await button('Review request').click();
    await button('Send request').waitFor();
    await main.getByRole('checkbox').check();
    const placing=page.waitForResponse(r=>r.url().endsWith('/api/book'));
    await button('Send request').click();
    const result=await (await placing).json();
    assert.equal(result.kind,kind);
    await main.getByRole('heading',{name:/request received|enquiry received/i}).waitFor();
    await page.goto('/enquiries?kind='+kind+'&show='+result.showId+'&venue='+result.venue+'&q='+result.ref);
    await main.getByText(result.ref,{exact:true}).click();
    await main.getByText(kind+'@example.invalid',{exact:true}).waitFor();
    if(group)await main.getByText('Vegetarian options').waitFor();
  }
  assert.equal(qa.prepare('SELECT count(*) n FROM receipts').get().n,initial);
}
