import assert from 'node:assert/strict';

export async function failuresCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const result=qa.prepare(`SELECT b.ref,f.reason,f.zone,f.guests,f.venue,f.journey,f.performance_date AS performanceDate
    FROM booking_failures f JOIN booking_recoveries r USING(journey)
    JOIN bookings b ON b.id=r.booking_id WHERE f.ref=b.ref AND f.reason='application-error' ORDER BY f.id DESC LIMIT 1`).get();
  assert.ok(result,'Needs the interrupted ticket issuance journey with recovered evidence.');
  await page.goto('/reports');
  const main=page.getByRole('main');
  await main.getByRole('link',{name:'Booking Failures & Recovery',exact:true}).click();
  await main.getByRole('heading',{name:'Booking Failures & Recovery'}).waitFor();
  for(const [name,value] of [['Venue',result.venue],['Seating Zone',result.zone],['Failure Reason',result.reason]]){
    await main.getByRole('combobox',{name,exact:true}).selectOption(value);
  }
  await main.getByLabel('Performance Date',{exact:true}).fill(result.performanceDate);
  await main.getByRole('button',{name:'Apply Filters'}).click();
  await page.waitForURL(url=>url.searchParams.get('reason')===result.reason);
  const table=main.getByRole('table',{name:'Booking failures'});
  const row=table.getByRole('row').filter({hasText:result.ref});
  await row.getByText('View attempts',{exact:true}).click();
  assert.match(await row.innerText(),/recovered/i);
  assert.ok(!(await main.innerText()).includes(result.journey));
  assert.doesNotMatch(await main.innerText(),/pat@example.invalid|Pat Guest|\\+27 82 123 4567/i);
  await page.reload();
  await row.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  return {applicationError:true,recovered:true,filtered:true};
}
