import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {staffPromotion} from './staff-sale.browser.mjs';
import {floorContractCheck} from './floor-contract.browser.mjs';
import {api} from './qa-browser.mjs';
import {setFamilyRate} from './family-rate.browser.mjs';

export async function corporateOfficeCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const context=page.context(),main=page.getByRole('main');
  const go=async path=>{
    const result=await page.goto(path,{waitUntil:'networkidle',timeout:25000});
    assert.equal(result.headers()['x-z2-qa'],'1');
    assert.equal(result.status(),200,path);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,path);
  };
  const get=(name)=>main.getByLabel(name,{exact:true});
  const click=(name)=>main.getByRole('button',{name,exact:true}).click({timeout:12000});
  const save=async(name,path='/api/corporate')=>{
    const [res]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith(path)&&r.request().method()==='POST',{timeout:15000}),
      click(name),
    ]);
    const data=await res.json();
    assert.equal(res.status(),200,data.error||name);
    return data;
  };
  const shows=qa.prepare(`SELECT id FROM shows s WHERE status='active' AND buyout=0 AND date>date('now','+4 days')
    AND venue='cape-town' ORDER BY (SELECT count(DISTINCT t.zone) FROM tables t WHERE t.show_id=s.id
      AND t.zone IN ('golden-circle','middle-ring') AND t.status='available' AND t.physical=1 AND t.configured=1
      AND t.booking_id IS NULL AND t.parent_id IS NULL AND t.capacity>=2) DESC,(SELECT count(*) FROM bookings b WHERE b.show_id=s.id AND b.archived=0),date DESC LIMIT 2`).all();
  assert.equal(shows.length,2);
  await go('/corporate?show='+shows[0].id);
  const existing=qa.prepare("SELECT 1 FROM sqlite_schema WHERE name='customer_links'").get()&&qa.prepare(`SELECT json_extract(f.data,'$.legalName') company
    FROM customer_companies f JOIN customer_links l ON l.company=f.id JOIN customer_profiles p ON p.customer=l.customer
    WHERE f.archived=0 AND p.archived=0 AND l.active=1 AND f.venue='cape-town' AND json_extract(p.data,'$.email') LIKE '%@example.invalid'
    ORDER BY f.id DESC LIMIT 1`).get();
  let company=existing?.company;
  if(!company){
    const suffix=randomUUID().slice(0,8);
    company='Fictional Palace '+suffix;
    const send=async body=>{
      const result=await api(context,'/api/customers',{method:'POST',headers:{origin:'http://localhost:4270'},
        data:{...body,request:randomUUID()}});
      assert.equal(result.status(),200);
      return result.json();
    };
    const base={action:'create',id:null,revision:0,venue:'cape-town'};
    const firm=await send({...base,tab:'companies',values:{legalName:company,tradingName:'',registrationNumber:'',vatNumber:'',
      billingEmail:'',phone:'',billingAddressLine1:'',billingAddressLine2:'',billingSuburb:'',billingCity:'',billingProvince:'',
      billingPostalCode:'',billingCountry:''}});
    const customer=await send({...base,tab:'customers',values:{name:'Ada Snow '+suffix,email:suffix+'@example.invalid',mobile:'',
      jobTitle:'',vip:'',dietary:'',notes:''}});
    await send({action:'link',tab:'customers',id:customer.id,revision:customer.revision,company:firm.id,companyRevision:firm.revision});
  }
  const choose=async (show,buyout=false)=>{
    await go('/corporate?show='+show+'&q='+encodeURIComponent(company)+(buyout?'&mode=buyout':''));
    await main.locator('select[name=contact]').selectOption({index:1});
  };
  await choose(shows[0].id);
  await get('Guests').fill('4');
  await get('Golden Circle').fill('2');
  await get('Middle Ring').fill('2');
  await get('Ticket total (R)').fill('3456.78');
  await get('Gratuity (R)').fill('120');
  await main.locator('select[name=basis]').selectOption('invoice-outstanding');
  await main.locator('input[name=consent]').check();
  const {ref}=await save('Create Corporate booking');
  await page.waitForURL('**/corporate?ref='+ref);
  const saved=()=>qa.prepare('SELECT id,status,paid,balance,guests,entitlements FROM bookings WHERE ref=?').get(ref);
  assert.equal(saved().balance,357678);
  assert.equal(JSON.parse(saved().entitlements).length,2);
  await click('Edit function details');
  await get('Event requirements').fill('Fictional dinner service');
  await get('Operational bar limit (R)').fill('590.25');
  await save('Save function details');
  await main.getByRole('button',{name:'Edit function details'}).waitFor();
  const detail='/corporate?ref='+ref;
  await go(detail);
  assert.equal(qa.prepare("SELECT json_extract(state,'$.operations.operationalBarLimit') amount FROM corporate_actions WHERE booking=? ORDER BY revision DESC LIMIT 1").get(saved().id).amount,590.25);
  for(const document of ['function-brief','bar-brief','checklist']){
    const pdf=await api(context,'/api/corporate/brief?ref='+ref+'&document='+document);
    assert.equal(pdf.status(),200);
    assert.equal((await pdf.body()).subarray(0,5).toString(),'%PDF-');
  }
  await floorContractCheck(page,shows[0].id,ref);
  await go('/payments?ref='+ref);
  await get('Amount received (R)').fill('3576.78');
  await get('Bank reference').fill('FICTION '+randomUUID());
  await page.getByLabel('Evidence note',{exact:true}).fill('Fictional statement checked');
  await page.getByLabel('I confirm this EFT was received.').check();
  await save('Record payment','/api/bookings/payment');
  assert.equal(saved().status,'confirmed');
  assert.equal(saved().balance,0);
  await go(detail);
  await main.getByText('Digital tickets · 4',{exact:true}).waitFor();
  const {id}=qa.prepare("SELECT id FROM tickets WHERE booking_id=? AND status='valid' ORDER BY id LIMIT 1").get(saved().id);
  const qr=await api(context,'/api/corporate/brief?ref='+ref+'&ticket='+id);
  assert.equal(qr.status(),200);
  assert.equal(qr.headers()['content-type'],'image/png');
  assert.ok((await qr.body()).length>100);
  await click('Allocate zones');
  const submitZone=main.getByRole('button',{name:'Save seating allocation',exact:true});
  await get('Golden Circle').fill('1');
  await main.getByText('4 guests · 1 remaining',{exact:true}).waitFor();
  assert.equal(await submitZone.isDisabled(),true);
  await get('Golden Circle').fill('2');
  await main.getByRole('combobox',{name:/Primary seating/}).selectOption('middle-ring');
  await save('Save seating allocation');
  await main.getByRole('button',{name:'Allocate zones'}).waitFor();
  await go(detail);
  await main.getByText('Middle Ring × 2',{exact:true}).waitFor();
  assert.deepEqual(JSON.parse(saved().entitlements),[{zoneId:'middle-ring',pax:2},{zoneId:'golden-circle',pax:2}]);
  assert.equal(saved().paid,357678);
  assert.equal(saved().balance,0);
  assert.equal(qa.prepare("SELECT count(*) n FROM tickets WHERE booking_id=? AND status='valid'").get(saved().id).n,4);
  const retained=await api(context,'/api/corporate/brief?ref='+ref+'&ticket='+id);
  assert.equal(retained.status(),200);
  assert.ok((await retained.body()).equals(await qr.body()));
  assert.equal(await main.getByRole('button',{name:'Add guests',exact:true}).count(),0);
  await click('Allocate zones');
  await get('Golden Circle').fill('0');
  await get('Middle Ring').fill('4');
  await save('Save seating allocation');
  await main.getByRole('button',{name:'Add guests',exact:true}).waitFor();
  const passes=()=>qa.prepare("SELECT id FROM tickets WHERE booking_id=? AND status='valid' ORDER BY id").all(saved().id).map(t=>t.id);
  const initial=passes();
  await click('Add guests');
  await get('New guest count').fill('5');
  await get('Reason for change').fill('Fictional fixed total attendance increase');
  await save('Save guest count');
  await main.getByText('Middle Ring × 5',{exact:true}).waitFor();
  await go(detail);
  assert.deepEqual([saved().guests,saved().paid,saved().balance,passes().length],[5,357678,0,5]);
  assert.deepEqual(passes().slice(0,4),initial);
  assert.ok((await (await api(context,'/api/corporate/brief?ref='+ref+'&ticket='+id)).body()).equals(await qr.body()));
  assert.equal((await api(context,'/api/corporate/brief?ref='+ref+'&ticket='+passes()[4])).status(),200);
  console.log('Fixed-total Corporate increase passed with preserved QR and one new pass.');
  await choose(shows[1].id,true);
  await get('Expected guests').fill('22');
  await get('Agreed package total (R)').fill('735421.03');
  const exclusive=await save('Create Buyout');
  await page.waitForURL('**/corporate?ref='+exclusive.ref);
  const flag=()=>qa.prepare('SELECT buyout FROM shows WHERE id=?').get(shows[1].id).buyout;
  assert.equal(flag(),1);
  await click('Allocate zones');
  await get('Golden Circle').fill('4');
  await save('Save seating allocation');
  await main.getByRole('button',{name:'Allocate zones'}).waitFor();
  await go('/corporate?mode=active');
  await main.getByRole('link').filter({hasText:exclusive.ref}).click();
  await page.waitForURL('**/corporate?ref='+exclusive.ref);
  await click('Reconcile Buyout');
  const name='Fictional dinner '+exclusive.ref;
  const source=Buffer.from('Fictional QA agreement '+exclusive.ref+' | '+name+' | 540000 - 40000 + 75000 + 67500 + 4230.73 | meals 4+1');
  await get('Source document').setInputFiles({name:'fictional-budget.txt',mimeType:'text/plain',buffer:source});
  await get('Documented package name').fill(name);
  await get('Original package excluding VAT (R)').fill('540000');
  await get('Discount excluding VAT (R)').fill('40000');
  await get('VAT on discounted package (R)').fill('75000');
  await get('Gratuity on original package (R)').fill('67500');
  await get('Revised total (R)').fill('646730.73');
  await click('Add charge');
  await get('Charge name').fill('Service allowance');
  await get('Amount (R)').fill('4230.73');
  await get('Description').fill('Fictional charge');
  await get('Quantity as recorded').fill('4+1');
  await get('Allocation unconfirmed').check();
  await save('Save reconciliation');
  await main.locator('summary').filter({hasText:name}).waitFor();
  await go('/corporate?ref='+exclusive.ref);
  await main.locator('summary').filter({hasText:name}).click();
  await main.getByText(/Allocation unconfirmed.*Supplier orders unchanged/).waitFor();
  const evidence=qa.prepare(`SELECT paid,total,balance,entitlements,details FROM bookings WHERE ref=?`).get(exclusive.ref);
  assert.deepEqual([evidence.paid,evidence.total,evidence.balance],[0,64673073,64673073]);
  assert.deepEqual(JSON.parse(evidence.entitlements),[{zoneId:'golden-circle',pax:4}]);
  assert.equal(JSON.parse(evidence.details).buyoutComponentAgreement.sourceSha256,createHash('sha256').update(source).digest('hex'));
  assert.ok(!evidence.details.includes(source.toString()));
  assert.equal(await main.getByRole('button',{name:'Reconcile Buyout'}).count(),0);
  await click('Release Buyout');
  await get('Release reason').fill('Fictional event moved');
  await save('Release performance');
  await main.getByText('Released',{exact:true}).waitFor();
  assert.equal(flag(),0);
  await go('/corporate?mode=active');
  assert.equal(await main.getByRole('link').filter({hasText:exclusive.ref}).count(),0);
  const promoCode=await staffPromotion(page,10);
  await choose(shows[1].id);
  await get('Guests').fill('5');
  await get('Golden Circle').fill('2');
  await get('Middle Ring').fill('3');
  await get('Split Zones / Paid + COMP').check();
  await get('Golden Circle · COMP').fill('1');
  await main.getByRole('combobox',{name:/Golden Circle · Category/}).selectOption('media');
  await get('Middle Ring · COMP').fill('1');
  await main.getByRole('combobox',{name:/Middle Ring · Category/}).selectOption('tradex');
  await main.locator('input[name=consent]').check();
  await main.locator('select[name=basis]').selectOption('invoice-outstanding');
  await get('Promo code').fill(promoCode.toLowerCase());
  await click('Review allocation');
  await main.getByText(new RegExp('Discount · '+promoCode)).waitFor();
  await main.getByRole('heading',{name:/Agreed total/}).waitFor();
  const mixed=await save('Create Corporate booking');
  await page.waitForURL('**/corporate?ref='+mixed.ref);
  await page.reload();
  await main.getByText('Golden Circle: 1 Paid + 1 Media / Middle Ring: 2 Paid + 1 Tradex',{exact:true}).first().waitFor();
  assert.equal(qa.prepare('SELECT count(*) n FROM tables WHERE booking_id=(SELECT id FROM bookings WHERE ref=?)').get(mixed.ref).n,0);
  assert.equal(await main.getByRole('button',{name:'Allocate zones',exact:true}).count(),0);
  const claim=qa.prepare(`SELECT b.subtotal,b.total,b.balance,b.paid,b.gratuity,b.discount,r.state,r.code,
    (SELECT count(*) FROM receipts WHERE booking_id=b.id) receipts FROM bookings b
    JOIN promo_redemptions r ON r.booking_id=b.id WHERE b.ref=?`).get(mixed.ref);
  assert.deepEqual([claim.receipts,claim.state,claim.paid,claim.balance,claim.code],[0,'confirmed',0,claim.total,promoCode]);
  assert.ok(claim.total>0&&claim.discount===Math.round(claim.subtotal/10)&&claim.total===claim.subtotal-claim.discount+claim.gratuity);
  console.log('Split Paid and COMP persisted with Media, Tradex and agreed promotion, no automatic assignment or payment.');
  await choose(shows[1].id);
  await get('Guests').fill('2');
  await get('Golden Circle').fill('2');
  await get('Ticket total (R)').fill('3281.57');
  await main.locator('select[name=basis]').selectOption('invoice-paid');
  await get('Amount received (R)').fill('3281.56');
  const bank='Fictional invoice '+randomUUID();
  await get('Bank reference').fill(bank);
  await get('Evidence note').fill('Checked isolated bank entry');
  await main.locator('input[name=confirmed]').check();
  await main.locator('input[name=consent]').check();
  await click('Create Corporate booking');
  await main.getByText('The EFT must match the full invoice total.',{exact:true}).waitFor();
  assert.equal(qa.prepare('SELECT count(*) n FROM eft_evidence WHERE bank=?').get(bank).n,0);
  assert.equal(await get('Bank reference').inputValue(),bank);
  await get('Amount received (R)').fill('3281.57');
  const paid=await save('Create Corporate booking');
  await page.waitForURL('**/corporate?ref='+paid.ref);
  await page.reload();
  await main.getByText(/Invoice paid by EFT/).first().waitFor();
  await main.getByRole('heading',{name:'Digital tickets · 2',exact:true}).waitFor();
  const invoice=qa.prepare(`SELECT b.status,b.paid,b.balance,r.amount,r.fee FROM bookings b
    JOIN receipts r ON r.booking_id=b.id JOIN eft_evidence e ON e.receipt=r.id
    JOIN corporate_actions a ON a.booking=b.id AND a.request=e.request WHERE b.ref=? AND e.bank=?`).all(paid.ref,bank);
  assert.deepEqual(invoice.map(r=>[r.status,r.paid,r.balance,r.amount,r.fee]),[['confirmed',328157,0,328157,0]]);
  await go('/payments?ref='+paid.ref);
  await main.getByText('EFT · '+bank,{exact:true}).waitFor();
  assert.equal(await main.getByRole('button',{name:'Record payment'}).count(),0);
  console.log('Corporate paid invoice rejected a cent mismatch then persisted one verified EFT, zero fee and two passes.');
  await choose(shows[1].id);
  await get('Guests').fill('3');
  await get('Golden Circle').fill('3');
  await get('Ticket total (R)').fill('3550.75');
  await main.locator('select[name=basis]').selectOption('invoice-outstanding');
  await main.locator('input[name=consent]').check();
  const adjusted=await save('Create Corporate booking');
  await page.waitForURL('**/corporate?ref='+adjusted.ref);
  await go('/payments?ref='+adjusted.ref);
  await get('Amount received (R)').fill('3021.31');
  await get('Bank reference').fill('Fictional part payment '+randomUUID());
  await get('Evidence note').fill('Fictional partial payment reviewed');
  await main.locator('input[name=confirmed]').check();
  await save('Record payment','/api/bookings/payment');
  await go('/corporate?ref='+adjusted.ref);
  await main.getByRole('heading',{name:'Digital tickets · 0',exact:true}).waitFor();
  await click('Edit agreement');
  await get('Ticket total (R)').fill('3021.31');
  await save('Save agreement');
  await main.getByRole('heading',{name:'Digital tickets · 3',exact:true}).waitFor();
  await go('/corporate?ref='+adjusted.ref);
  await main.getByText(/Invoice paid by EFT/).first().waitFor();
  const current=qa.prepare(`SELECT b.total,b.balance,b.payment,b.status,r.amount,r.status original FROM bookings b
    JOIN receipts r ON r.booking_id=b.id WHERE b.ref=?`).all(adjusted.ref);
  assert.deepEqual(current.map(r=>[r.total,r.balance,r.payment,r.status,r.amount,r.original]),
    [[302131,0,'fully_paid','confirmed',302131,'deposit_paid']]);
  console.log('Negotiated Corporate total cleared the remaining balance and released three passes without a second EFT.');
  await go('/corporate?ref='+paid.ref);
  await click('Cancel Booking');
  await main.getByText(/Corporate cancellation is at least 7 days before/).waitFor();
  await get('Cancellation reason').fill('Fictional office event withdrawn');
  await click('Confirm Cancellation');
  await page.waitForURL('**/bookings?selected='+paid.ref);
  await go('/corporate?ref='+paid.ref);
  await main.getByText('Cancelled',{exact:true}).first().waitFor();
  assert.equal(await main.getByRole('button',{name:'Cancel Booking'}).count(),0);
  assert.equal(await main.getByRole('link',{name:/Ticket .* QR/}).count(),0);
  await go('/payments?ref='+paid.ref);
  await main.getByRole('heading',{name:'Booking cancelled'}).waitFor();
  assert.equal(await main.getByRole('link',{name:'Review reinstatement'}).count(),0);
  await click('Check refund evidence');
  await main.getByText(/^For review /).waitFor();
  await get('Accounts review note').fill('Fictional invoice evidence reviewed');
  await click('Save review');
  await main.getByText(/Fictional invoice evidence reviewed ·/).waitFor();
  const cash=qa.prepare(`SELECT b.paid,json_extract(c.policy,'$.refundableAmount') refundable,
      (SELECT count(*) FROM tickets t WHERE t.booking_id=b.id AND t.status='cancelled') retired,
      (SELECT count(*) FROM receipts r WHERE r.booking_id=b.id) receipts
      FROM bookings b JOIN cancellations c ON c.booking_id=b.id WHERE b.ref=? AND b.status='cancelled'`).get(paid.ref);
  assert.deepEqual([cash.paid,cash.refundable,cash.receipts,cash.retired],[328157,3281.57,1,2]);
  console.log('Corporate cancellation retained one EFT, retired both passes and reopened the Accounts review.');
  // Only the loopback checkout may exercise non-invoice Corporate Pay Now.
  const originalRate=JSON.parse(qa.prepare('SELECT settings FROM environment').get().settings).operationalSettings?.friendsAndFamily?.['cape-town'];
  await setFamilyRate(page,'cape-town',654.32);
  await choose(shows[1].id);
  await get('Guests').fill('3');
  await get('Middle Ring').fill('3');
  await main.locator('select[name=basis]').selectOption('full');
  await main.getByRole('combobox',{name:'Staff pricing'}).selectOption('friends-family');
  await main.locator('input[name=consent]').check();
  await click('Review allocation');
  await main.getByText(/Transaction fee .*Outstanding/).waitFor();
  const pay=main.getByRole('button',{name:/Pay now .*Local only/});
  const payLabel=(await pay.textContent()).trim();
  const online=await save(payLabel);
  await page.waitForURL('**/corporate?ref='+online.ref);
  await go('/corporate?ref='+online.ref);
  await main.getByText(/Paid in full .*Local checkout/).waitFor();
  await main.getByRole('heading',{name:'Digital tickets · 3',exact:true}).waitFor();
  const receipt=qa.prepare(`SELECT b.total,b.paid,b.balance,r.amount,r.fee,d.gross,d.outcome FROM bookings b
    JOIN receipts r ON r.booking_id=b.id JOIN checkout_decisions d ON d.booking_id=b.id WHERE b.ref=?`).all(online.ref);
  assert.equal(receipt.length,1);
  const [charge]=receipt;
  assert.equal(charge.total,3*65432);
  assert.deepEqual([charge.balance,charge.paid,charge.amount,charge.fee,charge.gross,charge.outcome],
    [0,charge.total,charge.total,1000,charge.total+1000,'approved']);
  await setFamilyRate(page,'cape-town',originalRate?.enabled?originalRate.ratePerPerson:0);
  console.log('Corporate Pay Now reopened with saved Friends & Family pricing, one local decision, separate fee and three valid passes.');
  const original=page.viewportSize();
  try{
    await page.setViewportSize({width:390,height:844});
    await go(detail);
    await go('/corporate?ref='+online.ref);
    await go('/corporate?mode=packages&venue=cape-town');
  }finally{if(original)await page.setViewportSize(original)}
  console.log('Corporate Direct, protected edit, briefs, EFT, paid zone update and retained QR, Buyout price and allocation, release and mobile re-open verified.');
}
