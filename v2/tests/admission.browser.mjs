import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {randomUUID} from 'node:crypto';
import {api,forward} from './qa-browser.mjs';

export async function admissionCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const context=page.context();
  const selected=qa.prepare(`SELECT b.id,b.ref,b.show_id,b.balance,b.guests FROM bookings b
    JOIN guest_orders o ON b.id=o.booking_id AND o.actor='owner'
    WHERE b.imported=0 AND b.archived=0 AND b.status='confirmed' AND b.payment='deposit_paid'
      AND b.guests=2 AND b.balance>0
      AND b.guests=(SELECT count(*) FROM tickets t JOIN admission_tickets a ON t.id=a.ticket
       WHERE t.booking_id=b.id AND t.status='valid' AND a.show_id=b.show_id)
    ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(selected,'Run the guest checkout before checking arrivals');
  const {id,ref,show_id:show,balance}=selected;
  const financial=()=>qa.prepare(`SELECT b.total,b.paid,b.balance,b.payment,r.amount,r.fee,r.status
    FROM bookings b JOIN receipts r ON r.booking_id=b.id WHERE b.id=? ORDER BY r.id`).all(id);
  const amount=financial();
  const votes=()=>Number(qa.prepare("SELECT count(*) n FROM events WHERE target=? AND action='ticket.admitted'").get(ref).n);
  const submit=async(data)=>api(context,'/api/arrivals',{method:'POST',data,headers:{origin:'http://localhost:4270'}});
  const book='/book?ref='+ref;
  const initial=await page.goto(book);
  assert.equal(initial.headers()['x-z2-qa'],'1');
  const ticket=page.locator('summary').filter({hasText:'Ticket 1 of 2'});
  await ticket.click();
  const qr=page.getByAltText('Admission QR for ticket 1');
  await qr.waitFor();
  // Keep the freshly issued fictional QR entirely in memory. Never write a screenshot or its payload.
  const image=await qr.getAttribute('src');
  assert.ok(image.startsWith('data:image/png;base64,'));
  const input={name:'ticket.png',mimeType:'image/png',buffer:Buffer.from(image.split(',')[1],'base64')};
  const [fileDownload]=await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button',{name:'Download Ticket',exact:true}).click()
  ]);
  const chunks=[];
  try{
    const stream=await fileDownload.createReadStream();
    for await(const chunk of stream)chunks.push(chunk);
  }finally{await fileDownload.delete()}
  const pdf=Buffer.concat(chunks);
  const start=pdf.indexOf('stream\n',pdf.indexOf('4 0 obj'))+7;
  const imageData=await loadImage(pdf.subarray(start,pdf.indexOf('\nendstream',start)));
  const crop=createCanvas(340,340);
  crop.getContext('2d').drawImage(imageData,370,1668,340,340,0,0,340,340);
  const printed={...input,buffer:crop.toBuffer('image/png')};
  const previous=page.viewportSize();
  try{
    await page.setViewportSize({width:390,height:844});
    await page.goto('/arrivals?show='+show);
    await page.getByRole('heading',{name:'Arrivals'}).waitFor();
    await page.waitForLoadState('networkidle');
    const file=page.locator('input[type=file]');
    let unexpected=0;
    const guard=req=>{if(req.url().endsWith('/api/arrivals'))unexpected++};
    page.on('request',guard);
    await file.setInputFiles({...input,buffer:await QRCode.toBuffer(ref)});
    await page.getByRole('alert').filter({hasText:'Scan the admission QR'}).waitFor();
    page.off('request',guard);
    assert.equal(unexpected,0,'A scanned reference must never turn into a group lookup');
    await file.setInputFiles(printed);
    const badge=page.getByText(/^Balance Due/);
    await badge.waitFor();
    const formatted=new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR',minimumFractionDigits:2}).format(balance/100);
    const shrink=word=>word.replace(/\s/g,'');
    assert.ok(shrink(await badge.innerText()).includes(shrink(formatted)));
    assert.equal(await badge.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 191, 73)');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.equal(votes(),0);
    const read={show,entry:ref,action:'inspect'};
    const response=await submit(read);
    assert.equal(response.status(),200);
    const {record}=await response.json();
    const other={...read,action:'admit',selection:record.tickets[0].id,version:record.version,request:randomUUID()};
    let confirmed;
    await page.route('**/api/arrivals',async route=>{
      confirmed=await forward(route);
      await route.abort('failed');
    },{times:1});
    await page.getByRole('button',{name:'Check in ticket 1'}).click();
    await page.getByText(/Check-in could not be confirmed/).waitFor();
    assert.equal(confirmed.status(),200);
    assert.equal(votes(),1);
    assert.equal((await submit(other)).status(),409);
    await page.getByRole('button',{name:'Retry check-in'}).click();
    await page.getByText(/Previously saved/).waitFor();
    assert.equal(votes(),1);
    await page.getByRole('button',{name:'Next booking'}).click();
    await file.setInputFiles(input);
    await page.getByText(/Duplicate admission blocked/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Check in ticket 1'}).count(),0);
    assert.equal(votes(),1);
    await page.goto(book);
    await ticket.click();
    await page.getByText('Checked in',{exact:true}).first().waitFor();
    assert.equal(await qr.count(),0);
    await page.setViewportSize(previous);
    await page.goto('/arrivals');
    await page.getByRole('combobox',{name:'Performance'}).selectOption(String(show));
    await page.getByLabel('Ticket code or booking reference').fill(ref);
    await page.getByRole('button',{name:'Check ticket',exact:true}).click();
    await page.getByText('1 of 2 checked in').waitFor();
    await page.getByRole('button',{name:'Check in ticket 2'}).click();
    await page.getByText('2 of 2 checked in').waitFor();
    await badge.waitFor();
    await page.getByRole('link',{name:'Booking details'}).click();
    await page.getByRole('tab',{name:'Activity',exact:true}).click();
    const activity=page.getByRole('region',{name:'Booking activity'});
    await activity.getByText('Ticket admitted',{exact:true}).first().waitFor();
    assert.equal(await activity.getByText('Ticket admitted',{exact:true}).count(),2);
    assert.equal(votes(),2);
    assert.deepEqual(financial(),amount);
    assert.equal(qa.prepare('SELECT status FROM bookings WHERE id=?').get(id).status,'checked_in');
    console.log('Arrivals passed. Printed and digital QR, amber amount, lost-response retry, duplicate denial, manual arrival, guest and Admin readback, unchanged money.');
  }finally{await page.setViewportSize(previous);}
}
