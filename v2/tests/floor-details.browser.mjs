import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

// Use the order saved by the isolated guest journey. No new booking or edit.
export async function floorDetailCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const order=qa.prepare(`SELECT b.ref,b.id,b.show_id,b.payment,b.status,
    json_extract(b.details,'$.attendingGuestName') attending,json_extract(b.details,'$.requests') requests,
    json_extract(b.details,'$.addons') addons FROM bookings b JOIN shows s ON b.show_id=s.id
    WHERE b.source='online' AND b.imported=0 AND b.archived=0 AND b.status IN ('confirmed','checked_in')
      AND s.status NOT IN ('venue_closure','archived') AND json_type(b.details,'$.addons')='array'
    ORDER BY json_array_length(b.details,'$.addons') DESC,b.id DESC LIMIT 1`).get();
  assert.ok(order,'Requires a saved isolated online order.');
  const path='/api/floor/detail';
  const endpoint=r=>new URL(r.url()).pathname===path;
  const reads=[];
  const capture=r=>{if(endpoint(r))reads.push(r.method())};
  const previous=page.viewportSize();
  page.on('request',capture);
  try{
    const pageResult=await page.goto('/floor?show='+order.show_id+'&booking='+order.ref);
    assert.equal(pageResult.headers()['x-z2-qa'],'1');
    const side=page.locator('aside');
    const summary=side.locator('summary').filter({hasText:'Dietaries & requests'});
    const detail=side.locator('details').filter({hasText:'Dietaries & requests'});
    const refresh=detail.getByRole('button',{name:'Refresh details',exact:true});
    await summary.waitFor();
    assert.deepEqual(reads,[]);
    const expand=async button=>{
      const pending=page.waitForResponse(endpoint);
      await button.click();
      const response=await pending;
      assert.equal(response.status(),200);
      assert.match(response.headers()['cache-control'],/no-store/);
      const data=await response.json();
      assert.equal(data.reference,order.ref);
      assert.equal(data.party,order.id);
      assert.equal(data.show,order.show_id);
      assert.equal(data.imported,false);
      assert.equal(data.bookingStatus,order.status==='confirmed'?'Confirmed':'Checked in');
      assert.equal(data.paymentStatus,order.payment==='deposit_paid'?'Deposit paid':'Fully paid');
      assert.equal(data.requests,order.requests||'');
      const saved=JSON.parse(order.addons).filter(a=>a.id?.startsWith('dietary-'));
      assert.deepEqual(data.meals,saved.map(({name,quantity})=>({name,quantity})));
      assert.doesNotMatch(JSON.stringify(data),/"(fee|amount|phone|email|customer|ticketContacts|balance|unitPrice|price)":/);
      await refresh.waitFor();
      const display=await detail.innerText();
      for(const field of [data.bookingStatus,data.paymentStatus,data.attending,data.requests,...data.meals.map(a=>a.name+' × '+a.quantity)]){
        assert.ok(display.replace(/\s+/g,' ').includes(field.replace(/\s+/g,' ')));
      }
      return data;
    };
    const first=await expand(summary);
    const selection=new URLSearchParams({show:String(first.show),party:String(first.party),revision:String(first.revision+1),reference:first.reference});
    assert.equal((await api(page.context(),path+'?'+selection)).status(),409);
    assert.equal((await api(page.context(),path+'?'+selection+'&show=1')).status(),400);
    await page.setViewportSize({width:390,height:844});
    assert.deepEqual(await expand(refresh),first);
    await summary.click();
    await refresh.waitFor({state:'detached'});
    assert.deepEqual(await expand(summary),first);
    assert.deepEqual(reads,['GET','GET','GET']);
    const link=side.locator('a[href="/bookings?selected='+order.ref+'"]');
    await link.click();
    await page.getByRole('dialog',{name:'Booking details'}).getByText(order.ref,{exact:true}).waitFor();
    return {onDemand:true,refresh:true,sharedBookingDetails:true,stale:409,duplicate:400,orderedMeals:first.meals.length};
  }finally{
    page.off('request',capture);
    if(previous)await page.setViewportSize(previous);
  }
}
