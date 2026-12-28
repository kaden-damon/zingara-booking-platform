import assert from 'node:assert/strict';

export async function operationsCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const response=await page.goto('/operations');
  assert.equal(response.status(),200);
  assert.equal(response.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const open=async name=>{
    const dialog=main.getByRole('dialog');
    if(await dialog.count())await page.keyboard.press('Escape');
    await main.getByRole('button',{name,exact:true}).click();
    return main.getByRole('dialog',{name,exact:true});
  };
  await main.getByRole('heading',{name:'Platform Overview'}).waitFor();
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Maintenance controls',exact:true}).waitFor();
  await (await open('Live Activity')).getByText(/authenticated request/).waitFor();
  await main.getByText(/Anonymous visitors and public booking journeys are not measured/).waitFor();
  await (await open('System health and diagnostics')).getByText(/Overview read/).waitFor();
  await (await open('Advanced Tools')).getByRole('link',{name:'Payment reconciliation'}).waitFor();
  const payment=await open('Bookings & Payments');
  await payment.getByText(/PayFast activity, provider confirmations and ITNs are unverified/).waitFor();
  const totals=await payment.getByText(/^Outstanding bookings/).innerText();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  const link=payment.getByRole('link',{name:/^ZNG-/}).first();
  const ref=await link.count()?await link.innerText():'';
  await payment.getByRole('combobox',{name:'Period'}).selectOption('7d');
  if(ref)await payment.getByRole('searchbox',{name:'Booking reference'}).fill(ref);
  await payment.getByRole('button',{name:'Apply'}).click();
  await page.waitForURL(url=>url.searchParams.get('period')==='7d');
  await payment.getByRole('button',{name:'Close editor'}).click();
  await main.getByRole('button',{name:'Refresh Now'}).click();
  await payment.getByText(/^Active payment windows/).waitFor();
  assert.equal(await payment.getByText(/^Outstanding bookings/).innerText(),totals);
  assert.equal(await payment.getByRole('combobox',{name:'Period'}).inputValue(),'7d');
  if(ref)assert.equal(await payment.getByRole('link',{name:ref,exact:true}).count(),1);
  await open('Management feedback');
  await open('Recent activity');
  await page.keyboard.press('Escape');
  return {overview:true,paymentHistory:!!ref,diagnostics:true};
}
