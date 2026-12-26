import assert from 'node:assert/strict';
import QRCode from 'qrcode';

// Replace the source only. A real MediaStream feeds the rendered video and
// the application's unmodified decoder. No access to a device or its API.
async function installVideo({ticket,reference}){
  const frames={};
  for(const [key,value] of Object.entries({ticket,reference})){
    const img=new Image();
    img.src=value;
    await img.decode();
    frames[key]=img;
  }
  const tracks=[];
  const state={mode:'denied',calls:0,valid:true,late:null,
    stopped:()=>tracks.every(track=>track.readyState==='ended'),
    interrupt:()=>tracks.at(-1).dispatchEvent(new Event('ended'))};
  function synthetic(){
    const canvas=document.createElement('canvas');
    canvas.width=960;canvas.height=540;
    const ctx=canvas.getContext('2d');
    const frame=frames[state.mode];
    const capture=canvas.captureStream(12);
    const track=capture.getVideoTracks()[0];
    tracks.push(track);
    let tick=0;
    const timer=setInterval(()=>{
      if(track.readyState==='ended'){clearInterval(timer);return}
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      // Start with blank frames. Then keep presenting the same moving QR
      // until its track stops, exercising the reader's single-result guard.
      if(frame&&++tick>5)ctx.drawImage(frame,280+(tick%4),78,384,384);
    },80);
    return capture;
  }
  const mock=async options=>{
    state.calls++;
    state.valid&&=options.audio===false&&options.video.facingMode?.ideal==='environment';
    if(state.mode==='denied')throw new DOMException('Denied','NotAllowedError');
    if(state.mode==='missing')throw new DOMException('No camera','NotFoundError');
    if(state.mode==='pending')return new Promise(resolve=>{
      state.late=()=>{state.late=null;resolve(synthetic())};
    });
    return synthetic();
  };
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:mock}});
  window.scannerQA=state;
  return navigator.mediaDevices.getUserMedia===mock;
}

export async function scannerCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const selected=qa.prepare(`SELECT b.id,b.ref,b.show_id FROM bookings b
    JOIN guest_orders o ON b.id=o.booking_id AND b.ref=o.ref AND o.actor='owner'
    WHERE b.imported=0 AND b.archived=0 AND b.guests=2 AND b.status='confirmed'
      AND b.guests=(SELECT count(*) FROM tickets t JOIN admission_tickets a ON t.id=a.ticket
        WHERE t.booking_id=b.id AND t.status='valid' AND a.show_id=b.show_id)
    ORDER BY b.id DESC LIMIT 1`).get();
  assert.ok(selected,'Run guest checkout before the scanner check.');
  const {id,ref,show_id:show}=selected;
  const record=()=>qa.prepare(`SELECT b.show_id,b.paid,b.balance,b.status,t.id,t.status ticket,
    (SELECT count(*) FROM events WHERE target=b.ref AND action='ticket.admitted') admitted
    FROM bookings b JOIN tickets t ON t.booking_id=b.id WHERE b.id=? ORDER BY t.id`).all(id);
  const before=record();
  const first=await page.goto('/book?ref='+ref);
  assert.equal(first.headers()['x-z2-qa'],'1');
  const pass=page.waitForResponse(r=>r.url().endsWith('/api/book')&&r.request().method()==='POST'&&
    r.request().postDataJSON().action==='ticket');
  await page.locator('summary').filter({hasText:'Ticket 1 of 2'}).click();
  const code=(await (await pass).json()).code;
  assert.ok(/^Z2-[\w-]{32}$/.test(code));
  const ticket=await page.getByAltText('Admission QR for ticket 1').getAttribute('src');
  assert.ok(ticket?.startsWith('data:image/png;base64,'));
  const other=await QRCode.toDataURL(ref,{width:384,margin:4});
  const previous=page.viewportSize();
  const destination=await page.goto('/arrivals?show='+show);
  assert.equal(destination.headers()['x-z2-qa'],'1');
  await page.waitForLoadState('networkidle');
  assert.ok(await page.evaluate(installVideo,{ticket,reference:other}));
  const input=page.getByLabel('Ticket code or booking reference');
  const button=name=>page.getByRole('button',{name,exact:true});
  const inspect=()=>page.waitForResponse(r=>r.url().endsWith('/api/arrivals')&&r.request().method()==='POST');
  const alert=text=>page.getByRole('alert').filter({hasText:text}).waitFor();
  const matched=async()=>{
    await button('Check in ticket 1').waitFor();
    assert.equal(await button('Check in ticket 2').count(),0);
    assert.equal(await page.getByRole('button',{name:/^Check in all/}).count(),0);
    assert.ok(await input.evaluate(el=>!el.value));
  };
  const camera=async mode=>{
    // Never click the camera button if the isolated synthetic source is missing.
    assert.ok(await page.evaluate(mode=>{
      const state=window.scannerQA;
      if(!state||!Object.hasOwn(navigator,'mediaDevices')||!state.stopped())return false;
      state.mode=mode;
      return true;
    },mode));
    await button('Scan QR').click();
  };
  // Poll from the test process. Keep the application CSP enforced in Chrome.
  async function until(check){
    const deadline=Date.now()+7000;
    while(Date.now()<deadline){
      if(await page.evaluate(check))return;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    throw new Error('Scanner did not reach the expected state.');
  }
  const live=()=>until(()=>{
    const video=document.querySelector('video');
    return video?.readyState>=2&&video.videoWidth===960&&!video.paused;
  });
  const stopped=async()=>{
    await button('Scan QR').waitFor();
    await until(()=>window.scannerQA.stopped());
    assert.equal(await page.locator('video').count(),0);
  };
  let requests=0,blocked=0;
  const guard=async route=>{
    const body=route.request().postDataJSON();
    if(body.action!=='inspect'||body.show!==show){blocked++;return route.abort()}
    requests++;
    return route.fallback();
  };
  await page.route('**/api/arrivals',guard);
  try{
    await input.focus();
    for(const terminator of ['Enter','Tab']){
      assert.ok(await input.evaluate(el=>el===document.activeElement));
      const count=requests;
      const response=inspect();
      await page.keyboard.type(code);
      await page.keyboard.press(terminator);
      await page.keyboard.press('Enter');
      assert.equal((await response).status(),200);
      await matched();
      assert.equal(requests,count+1);
      await button('Next booking').click();
    }
    // Tab must remain ordinary keyboard navigation for a manual booking reference.
    await input.fill(ref);
    await input.press('Tab');
    assert.ok(await button('Check ticket').evaluate(el=>el===document.activeElement));
    assert.equal(requests,2);
    // A syntactically valid 1.0 code may reach inspection. No authority is
    // inferred from the format, including a replacement-ticket suffix.
    const unknown='ZNG-ZZZZZZ-99RTEST';
    const denied=inspect();
    await input.fill(unknown);
    await input.press('Tab');
    assert.ok([404,409].includes((await denied).status()));
    await page.locator('main').getByRole('alert').waitFor();
    const deniedImage=inspect();
    await page.locator('input[type=file]').setInputFiles({name:'test.png',mimeType:'image/png',
      buffer:await QRCode.toBuffer(unknown,{width:384,margin:4})});
    assert.ok([404,409].includes((await deniedImage).status()));
    await page.locator('main').getByRole('alert').waitFor();
    await page.setViewportSize({width:390,height:844});
    for(const [mode,message] of [['denied','Camera permission denied'],['missing','No usable camera found']]){
      await camera(mode);await alert(message);await stopped();
      assert.ok(await input.isEnabled());
    }
    await camera('pending');
    await until(()=>!!window.scannerQA.late);
    await button('Stop camera').click();
    await page.evaluate(()=>window.scannerQA.late());
    await stopped();
    await camera('blank');await live();
    await page.evaluate(()=>window.scannerQA.interrupt());
    await alert('Camera disconnected');await stopped();
    await camera('blank');await live();
    const choices=page.getByRole('combobox',{name:'Performance'});
    const alternate=await choices.evaluate(el=>[...el.options].find(o=>!o.disabled&&!o.selected)?.value);
    assert.ok(alternate);
    await choices.selectOption(alternate);await stopped();
    await choices.selectOption(String(show));
    await camera('blank');await live();
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await stopped();
    await camera('blank');await live();
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await stopped();
    await camera('reference');
    await alert('Scan the admission QR');await stopped();
    assert.equal(requests,4,'A QR containing only a reference cannot start a party inspection.');
    const scanned=inspect();
    await camera('ticket');
    assert.equal((await scanned).status(),200);
    await matched();await stopped();
    assert.equal(requests,5);
    assert.equal(blocked,0);
    assert.ok(await page.evaluate(()=>window.scannerQA.valid&&window.scannerQA.calls===9));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(record(),before);
    console.log('Scanner passed. Live synthetic QR frames, denied and interrupted camera, Enter and Tab, unknown 1.0 codes, no admissions.');
  }finally{
    await page.unroute('**/api/arrivals',guard);
    // Leave the document to dispose the synthetic source and in-memory images.
    await page.goto('/book?mine=1');
    if(previous)await page.setViewportSize(previous);
  }
}
