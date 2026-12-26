import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';
import {randomUUID} from 'node:crypto';
import {purchaseWithPromo} from './guest.browser.mjs';
import {promoRegisterCheck} from './register-promo.browser.mjs';

export async function promotionsCheck(page){
  assert.equal(process.env.Z2_QA,'1');
  const path='/settings/promotions';
  const open=async()=>{
    const response=await page.goto(path,{waitUntil:'networkidle'});
    assert.equal(response.headers()['x-z2-qa'],'1');
    assert.equal(response.status(),200);
    await page.getByRole('heading',{name:'Promo codes',exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  };
  await open();
  const main=page.getByRole('main');
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
  const submit=async(scope,name)=>{
    const pending=page.waitForResponse(res=>res.url().endsWith('/api'+path)&&res.request().method()==='POST');
    await button(scope,name).click();
    const saved=await pending;
    assert.equal(saved.status(),200);
    const read=await api(page.context(),'/api'+path);
    assert.equal(read.status(),200);
    const record=(await read.json()).promotions.find(item=>item.code===code);
    assert.ok(record);
    return record;
  };
  const code='QA'+randomUUID().slice(0,8).toUpperCase();
  const card=main.getByRole('article').filter({hasText:code});
  const state=name=>card.getByText(name,{exact:true}).waitFor();
  const form=main.getByRole('form',{name:'Promotion'});
  await button(main,'New promo code').click();
  await form.getByLabel('Promo code',{exact:true}).fill(code.toLowerCase());
  await form.getByLabel('Internal name').fill('Fictional promotion');
  await form.getByLabel('Discount value').fill('5');
  await form.getByRole('combobox',{name:'Venue',exact:true}).selectOption('cape-town');
  await form.getByLabel('Usage limit').fill('1');
  const created=await submit(form,'Save promo code');
  await state('Disabled');
  await open();
  await button(card,'Edit').click();
  assert.equal(await form.getByLabel('Promo code',{exact:true}).inputValue(),code);
  await form.getByLabel('Discount value').fill('10');
  const edited=await submit(form,'Save promo code');
  assert.equal(edited.id,created.id);
  assert.ok(edited.revision>created.revision);
  await card.getByText(/Fictional promotion · 10%/).waitFor();
  await state('Disabled');
  await submit(card,'Activate');
  await state('Active');
  try{
    const {ref}=await purchaseWithPromo(page,code,30800);
    await promoRegisterCheck(page,ref,code);
    await open();
    await state('Usage Exhausted');
    await card.getByText(/1 redeemed · 0 held · Limit 1/).waitFor();
    assert.equal(await card.getByRole('link',{name:'Bookings'}).getAttribute('href'),'/bookings?promo='+code);
  }finally{
    await open();
    await submit(card,'Disable');
    await state('Disabled');
  }
  await open();
  await state('Disabled');
  return {created:true,edited:true,redeemed:true,disabled:true};
}
