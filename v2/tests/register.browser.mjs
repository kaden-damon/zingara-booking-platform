import assert from 'node:assert/strict';

export async function registerCheck(page,qa){
  const secondary=qa.prepare(`SELECT b.ref,b.show_id,b.payment,s.venue,json_extract(e.value,'$.pax') pax
    FROM bookings b JOIN shows s ON s.id=b.show_id JOIN json_each(b.entitlements) e
    WHERE b.archived=0 AND b.source='corporate-direct' AND b.zone<>'middle-ring'
      AND json_extract(e.value,'$.zoneId')='middle-ring' AND b.imported=1 LIMIT 1`).get();
  assert.ok(secondary);
  const archived=qa.prepare('SELECT ref FROM bookings WHERE archived=1 ORDER BY id DESC LIMIT 1').get();
  const apply=()=>page.getByRole('button',{name:'Apply',exact:true}).click();
  const search=page.getByLabel('Booking reference or guest');
  const dialog=page.getByRole('dialog');
  await page.goto('/bookings');
  await search.fill(secondary.ref);
  for(const [name,id] of [['Booking type','corporate'],['Venue',secondary.venue],['Performance',String(secondary.show_id)],
    ['Payment',secondary.payment],['Seating','middle-ring']]){
    await page.getByRole('combobox',{name,exact:true}).selectOption(id);
  }
  await apply();
  await page.waitForURL(url=>url.searchParams.get('kind')==='corporate');
  await page.getByText(secondary.ref,{exact:true}).click();
  const middle=dialog.locator('dt').filter({hasText:'Middle Ring'});
  assert.equal(await middle.locator('+ dd').innerText(),secondary.pax+' '+(secondary.pax===1?'guest':'guests'));
  await page.getByRole('button',{name:'Close booking'}).click();
  await page.waitForURL(url=>!url.searchParams.has('selected'));
  await page.getByRole('combobox',{name:'Booking type'}).selectOption('standard');
  await apply();
  await page.getByText('No matching bookings',{exact:true}).waitFor();
  await page.goto('/bookings');
  await search.fill(archived.ref.toLowerCase());
  await apply();
  await page.getByText(archived.ref,{exact:true}).click();
  await dialog.getByText(/· Archived/).waitFor();
}
