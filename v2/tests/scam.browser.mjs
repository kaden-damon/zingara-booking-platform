import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {api,forward} from './qa-browser.mjs';

export async function reportCheck(page,qa) {
  assert.equal(process.env.Z2_QA,'1');
  const origin='http://localhost:4270';
  const route='/api/admin/scam-reports/submit';
  const pattern=origin+route+'*';
  const main=page.getByRole('main');
  const field=name=>main.getByLabel(name,{exact:true});
  const button=name=>main.getByRole('button',{name,exact:true});
  const viewport=page.viewportSize();
  const bytes=await sharp({create:{width:40,height:24,channels:3,background:'#453810'}}).png().toBuffer();
  const hash=createHash('sha256').update(bytes).digest('hex');
  let creates=0,uploads=0,key='',report;
  const intercept=async request=>{
    const req=request.request();
    const url=new URL(req.url());
    assert.equal(url.origin,origin);
    assert.equal(req.method(),'POST');
    if (!url.search) {
      const body=req.postDataJSON();
      assert.equal(body.acknowledged,true);
      assert.equal(body.contactEmail,'case@example.invalid');
      assert.equal(body.website,'https://listing.example.invalid/tickets');
      assert.equal(body.amountPaid,'550.25');
      assert.equal(body.paymentMethod,'EFT');
      assert.ok(body.submissionKey);
      if (++creates===1) {
        key=body.submissionKey;
        // The first report is durably saved but the browser loses the reply.
        const response=await forward(request);
        assert.ok(response.ok());
        report=await response.json();
        return request.abort('failed');
      }
      assert.ok(key===body.submissionKey);
    } else {
      assert.equal(url.search,'?upload=true');
      const headers=req.headers();
      assert.ok(headers['x-submission-key']===key);
      assert.ok(headers['x-report-id']===String(report.id));
      assert.equal(headers['content-type'],'image/png');
      assert.ok(!headers['x-upload-token'] && !headers['x-file-name'] && !headers.authorization);
      if (++uploads===1) {
        // Lose a committed image response too. Retry must not duplicate evidence.
        const response=await api(page.context(),route+'?upload=true',{method:'POST',data:req.postDataBuffer(),
          headers:{origin,'content-type':'image/png','x-report-id':String(report.id),'x-submission-key':key}});
        assert.ok(response.ok());
        return request.abort('failed');
      }
    }
    return request.fallback();
  };
  const target=await page.goto(origin+'/report-a-scam');
  assert.equal(target.headers()['x-z2-qa'],'1');
  await page.route(pattern,intercept);
  try {
    await page.setViewportSize({width:390,height:844});
    await main.getByRole('heading',{name:'Report a Scam'}).waitFor();
    await field('Your name').fill('Alex Example');
    await field('Your email').fill('case@example.invalid');
    await field('What happened?').fill('Fictional ticket listing. No money was sent.');
    await main.getByText('Contact and payment details (optional)',{exact:true}).click();
    await field('Website or listing').fill('https://listing.example.invalid/tickets');
    await field('Telephone or WhatsApp').fill('123');
    await field('Reported email').fill('listing@example.invalid');
    await field('Amount paid (R)').fill('550.25');
    await field('Payment method').fill('EFT');
    await main.getByText('Privacy and safety',{exact:true}).click();
    assert.equal(await main.getByRole('link',{name:'Privacy Policy'}).getAttribute('href'),'/book?policy=privacy-policy');
    await main.getByRole('checkbox').check();
    await button('Submit report').click();
    await main.getByText('Check the reported telephone number.',{exact:true}).waitFor();
    assert.equal(creates,0);
    await field('Telephone or WhatsApp').fill('+1 202 555 0123');
    await main.locator('summary').filter({hasText:'Supporting images'}).click();
    const photo={name:'fictional.png',mimeType:'image/png',buffer:bytes};
    const input=main.locator('input[type=file]');
    await input.setInputFiles(Array.from({length:6},(_,i)=>({...photo,name:'fictional-'+i+'.png'})));
    await main.getByText('Choose up to five images, each smaller than 4 MB.',{exact:true}).waitFor();
    await input.setInputFiles(photo);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await button('Submit report').click();
    await main.getByText('Your report could not be saved. Please try again.',{exact:true}).waitFor();
    assert.equal(await field('Your email').inputValue(),'case@example.invalid');
    await button('Submit report').click();
    await main.getByText('Your report is saved, but some images could not be added. Retry the remaining images within 30 minutes.',{exact:true}).waitFor();
    await main.getByText('Report saved: '+report.reference,{exact:true}).waitFor();
    await button('Retry images').click();
    await main.getByRole('heading',{name:'Report Received'}).waitFor();
    await main.getByText(report.reference,{exact:true}).waitFor();
    await main.getByText('This does not confirm a booking, guarantee admission, establish fraud or guarantee recovery of money. Contact your bank or payment provider promptly, and consider reporting suspected criminal activity to the police.',{exact:true}).waitFor();
    assert.deepEqual([creates,uploads],[2,2]);
    assert.equal(qa.prepare("SELECT count(*) n FROM scam_reports WHERE id=? AND reference=? AND dataset='preview'").get(report.id,report.reference).n,1);
    const rows=qa.prepare('SELECT sha256 FROM scam_evidence WHERE report_id=?').all(report.id);
    assert.equal(rows.length,1);
    assert.equal(rows[0].sha256,hash);
    await button('Back').click();
    await page.waitForURL(origin+'/scam-reports');
    return report.reference;
  } finally {
    await page.unroute(pattern,intercept);
    if (viewport) await page.setViewportSize(viewport);
  }
}
