import assert from 'node:assert/strict';
import {api} from './qa-browser.mjs';

export async function feedbackCheck(page,qa,screen=async()=>{}){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(String(qa.prepare('PRAGMA database_list').get()?.file).endsWith('/.state/qa.sqlite'));
  const initial=page.viewportSize(),main=page.getByRole('main');
  const go=async destination=>{
    const response=await page.goto(destination,{waitUntil:'networkidle'});
    assert.equal(response.headers()['x-z2-qa'],'1');
  };
  const button=name=>page.getByRole('button',{name,exact:true});
  const endpoint='/api/communications/feedback';
  const post=async label=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(endpoint)&&r.request().method()==='POST'),button(label).click()]);
    assert.equal(response.status(),200);
    return response.request().postDataJSON();
  };
  await go('/communications/compose');
  await button('Show templates').click();
  const editor=page.getByRole('dialog',{name:'Show templates'});
  assert.equal(await editor.getByLabel('Message template').locator('option').count(),15);
  await editor.getByLabel('Message template').selectOption('email-show-reminder');
  assert.equal(await editor.getByLabel('Fallback wording').getAttribute('readonly')!==null,true);
  await editor.getByLabel('Message template').selectOption('email-reservation-confirmed');
  await editor.getByText('Message fields',{exact:true}).click();
  await screen('show-templates');
  await page.keyboard.press('Escape');
  await go('/communications/feedback');
  await main.getByRole('heading',{name:'Booking feedback'}).waitFor();
  await screen('feedback-admin');
  await button('Invitation template').click();
  await page.getByText('Preview wording',{exact:true}).click();
  await screen('feedback-template');
  await page.keyboard.press('Escape');
  const submissions=()=>qa.prepare('SELECT count(*) n FROM booking_feedback_submissions').get().n;
  const before=submissions();
  await page.setViewportSize({width:820,height:1000});
  await button('Approval preview').click();
  const dialog=page.getByRole('dialog',{name:'Approval preview'});
  await dialog.locator('input[name=recipient][value=owner]').check();
  await screen('feedback-approval');
  const input=await post('File preview');
  await dialog.getByText('Preview filed').waitFor();
  const replay=await api(page.context(),endpoint,{method:'POST',headers:{origin:'http://localhost:4270'},data:input});
  assert.equal(replay.status(),200);
  const records=qa.prepare('SELECT id,delivery FROM booking_feedback_invitations WHERE request=?').all(input.request);
  assert.equal(records.length,1);
  await go('/communications?mine=1&topic=booking-feedback');
  await main.locator('#delivery-'+records[0].delivery).getByRole('link',{name:'Open'}).click();
  await page.getByRole('dialog',{name:'Message'}).locator('a[href*="/communications/feedback/guest"]').click();
  await page.waitForURL('**/communications/feedback/guest?invitation='+records[0].id);
  await page.setViewportSize({width:390,height:844});
  for(const [name,value] of Object.entries({rating:'3',showDateEase:'4',seatingEase:'2',checkoutEase:'5',paymentConfidence:'yes',bookingDevice:'mobile'}))
    await main.locator('select[name='+name+']').selectOption(value);
  await main.locator('input[name=contactRequested]').check();
  await screen('feedback-phone');
  await button('Review answers').click();
  await button('Edit answers').click();
  assert.equal(await main.locator('select[name=rating]').inputValue(),'3');
  await button('Review answers').click();
  await post('Complete preview');
  await main.getByText('Preview complete. No customer feedback was created.').waitFor();
  assert.equal(submissions(),before);
  await page.setViewportSize(initial);
  await main.getByRole('link',{name:'My messages'}).click();
  await main.getByRole('heading',{name:'My messages'}).waitFor();
  console.log('Feedback template, private staff preview replay, account-bound Guest questionnaire, no customer submission.');
}
