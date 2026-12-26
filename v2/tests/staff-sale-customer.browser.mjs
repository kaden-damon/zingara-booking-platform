import assert from 'node:assert/strict';

// Follow staffSaleCheck on the isolated copy. Reuse only the known fictional
// purchaser. Do not issue another order, capture any pass or follow a guest URL.
export async function staffSaleCustomerCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  assert.match(qa.prepare('PRAGMA database_list').get().file,/\/\.state\/qa\.sqlite$/);
  const email='staff-sale@example.invalid';
  const row=qa.prepare(`SELECT b.customer_id,b.show_id FROM bookings b
    JOIN guest_orders o ON o.booking_id=b.id AND o.ref=b.ref AND o.actor='internal-staff:'||b.ref
    WHERE b.imported=0 AND b.source='admin' AND json_extract(b.details,'$.customer.email')=?
      AND json_extract(b.details,'$.customer.name')='Fictional Party' ORDER BY b.id DESC LIMIT 1`).get(email);
  assert.ok(row,'Run the fictional staff sale first.');
  const counts=()=>qa.prepare(`SELECT (SELECT count(*) FROM customers) people,(SELECT count(*) FROM bookings) orders,
    (SELECT count(*) FROM receipts) receipts`).get();
  const before=counts();
  const opened=await page.goto('/bookings/new?show='+row.show_id);
  assert.equal(opened.headers()['x-z2-qa'],'1');
  const main=page.getByRole('main');
  const field=name=>main.getByLabel(name,{exact:true});
  const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/bookings/staff-sale/customer'));
  await field('Email (optional)').fill(email);
  const response=await result;
  assert.equal(response.status(),200);
  assert.match(response.headers()['cache-control'],/no-store/);
  const matches=main.getByRole('group',{name:'Select existing customer'});
  await matches.getByRole('button',{name:'Fictional Party',exact:true}).click();
  assert.equal(await main.locator('input[name="customerId"]').inputValue(),String(row.customer_id));
  assert.equal(await field('First name').inputValue(),'Fictional');
  assert.equal(await field('Last name').inputValue(),'Party');
  assert.ok(await field('Email (optional)').inputValue()===email);
  assert.ok(!await field('Mobile (optional)').isEditable());
  await main.getByRole('button',{name:'Use another customer'}).click();
  assert.equal(await main.locator('input[name="customerId"],input[name="customerStamp"]').count(),0);
  for(const name of ['First name','Last name','Email (optional)','Mobile (optional)']){
    assert.ok(await field(name).isEditable());
    assert.equal(await field(name).inputValue(),'');
  }
  assert.deepEqual(counts(),before);
  console.log('Existing fictional staff sale purchaser selected and cleared without another booking.');
}
