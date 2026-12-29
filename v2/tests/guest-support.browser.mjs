import assert from 'node:assert/strict';
import sharp from 'sharp';

// An isolated browser with no saved identity. Staff use a different context.
export async function guestSupportCheck(staff,qa,origin='http://localhost:4270',snap=async()=>{}){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(qa.prepare('PRAGMA database_list').get().file.endsWith('/.state/qa.sqlite'));
  const anonymous=await staff.context().browser().newContext({baseURL:origin,hasTouch:true,viewport:{width:390,height:844}});
  await anonymous.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const guest=await anonymous.newPage();
  guest.setDefaultTimeout(8000);
  const main=guest.locator('main');
  const visit=async path=>{
    const response=await guest.goto(path);
    assert.equal(response.headers()['x-z2-qa'],'1');
    assert.equal(response.status(),200);
  };
  const invariant=()=>['bookings','tickets','receipts'].map(table=>qa.prepare('SELECT count(*) n FROM '+table).get().n);
  const before=invariant();
  try{
    await visit('/login');
    await guest.getByRole('link',{name:'Guest support'}).click();
    await main.getByRole('heading',{name:'Contact Box Office'}).waitFor();
    await snap(guest,'contact');
    assert.equal(await main.locator('a[href^="tel:"]').count(),1);
    assert.equal(await main.locator('a[href^="mailto:"]').count(),1);
    await guest.getByRole('button',{name:'Navigation',exact:true}).click();
    await guest.getByRole('dialog').getByText('Verify a booking').click();
    await guest.waitForURL(origin+'/verify');
    await guest.waitForLoadState('load');
    await guest.evaluate(()=>document.fonts.ready);
    await main.getByLabel('Booking reference').fill('PREVIEW-PAID-CPT');
    await main.getByLabel('Booking email').fill('guest@example.invalid');
    assert.equal(await main.getByLabel('Booking reference').inputValue(),'PREVIEW-PAID-CPT');
    await snap(guest,'verify');
    await main.getByRole('button',{name:'Send code'}).click();
    const code=await main.locator('p strong').innerText();
    assert.match(code,/^\d{6}$/);
    await main.getByLabel('Verification code').fill(code);
    await main.getByRole('button',{name:'Verify',exact:true}).click();
    await main.getByRole('heading',{name:'Booking Verified'}).waitFor();
    assert.doesNotMatch(await main.innerText(),/PREVIEW-PAID|example.invalid|Balance Due/);
    await main.getByText('Check a ticket',{exact:true}).click();
    await main.getByLabel('Ticket code').fill('PREVIEW-TICKET-PAID');
    await main.getByRole('button',{name:'Check ticket'}).click();
    await main.getByText('Ticket Verified',{exact:true}).waitFor();
    await snap(guest,'verified');
    await main.getByRole('button',{name:'Report a Scam'}).click();
    await main.getByRole('heading',{name:'Report a Scam'}).waitFor();
    const denied=await guest.evaluate(async()=>Promise.all(['/api/admin/scam-reports','/api/admin/scam-reports/submit',
      '/api/admin/verification-preview','/api/scam-reports','/api/verify'].map(async path=>(await fetch(path,{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'list',dataset:'live'})
      })).status)));
    assert.deepEqual(denied,[401,401,401,403,403]);
    await main.getByLabel('Your name').fill('Preview Guest');
    await main.getByLabel('Your email').fill('case@example.invalid');
    await main.getByLabel('What happened?').fill('Fictional listing for a ticket. No payment made.');
    await main.locator('summary').filter({hasText:'Supporting images'}).click();
    const buffer=await sharp({create:{width:60,height:45,channels:3,background:'#FFD437'}}).png().toBuffer();
    await main.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer});
    await main.getByRole('checkbox').check();
    await snap(guest,'report');
    await main.getByRole('button',{name:'Submit report'}).click();
    await main.getByRole('heading',{name:'Report Received'}).waitFor();
    const ref=(await main.locator('h2').innerText()).trim();
    assert.match(ref,/^SCAM-\d+$/);
    await snap(guest,'received');
    await visit('/contact?policy=privacy-policy');
    await main.getByRole('heading',{name:/privacy/i}).first().waitFor();
    const row=qa.prepare('SELECT id,status FROM scam_reports WHERE reference=?').get(ref);
    assert.equal(row.status,'new');
    const evidence=qa.prepare('SELECT id FROM scam_evidence WHERE report_id=?').all(row.id);
    assert.equal(evidence.length,1);
    assert.equal(await guest.evaluate(async id=>(await fetch('/api/admin/scam-reports/evidence?id='+id)).status,evidence[0].id),401);
    const copies=qa.prepare('SELECT * FROM scam_alert_simulations WHERE report_id=? ORDER BY rowid').all(row.id);
    assert.deepEqual(copies.map(c=>c.copy+' '+c.recipient),['to Tracy','to Fatima','cc Kaden']);
    for(const c of copies){
      assert.ok(c.subject.includes(ref));
      assert.doesNotMatch(c.message,/example.invalid|Fictional listing|Preview Guest/);
    }
    await staff.setViewportSize({width:1440,height:960});
    const register=await staff.goto('http://localhost:4270/scam-reports');
    assert.equal(register.headers()['x-z2-qa'],'1');
    const desk=staff.locator('main');
    const entry=desk.getByRole('button').filter({hasText:ref});
    await entry.click();
    await desk.getByRole('img',{name:'Submitted evidence 1'}).waitFor();
    await desk.getByText('Advanced Options',{exact:true}).click();
    await desk.getByRole('button',{name:'Preview alert'}).click();
    await desk.getByText(/Simulation only/).waitFor();
    await desk.getByLabel('Internal note').fill('Fixture reviewed');
    await desk.getByRole('button',{name:'Mark as Reviewed'}).click();
    await desk.getByText('Report reviewed.',{exact:true}).waitFor();
    await desk.getByRole('button',{name:'Reviewed',exact:true}).click();
    await entry.click();
    await desk.getByText('History',{exact:true}).click();
    for(const text of ['Marked as reviewed','Alert simulated','Evidence added'])await desk.getByText(text,{exact:true}).waitFor();
    await snap(staff,'staff-history');
    assert.ok(qa.prepare('SELECT reviewed_at FROM scam_reports WHERE id=?').get(row.id).reviewed_at);
    assert.deepEqual(invariant(),before);
  }finally{
    await anonymous.close();
  }
}
