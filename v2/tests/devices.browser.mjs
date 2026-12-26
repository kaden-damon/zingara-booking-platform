import {api,browserOptions} from './qa-browser.mjs';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {TOTP} from 'otpauth';
import assert from 'node:assert/strict';

assert.equal(process.env.Z2_QA,'1');
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const browser=await chromium.launch(browserOptions);
const baseURL='http://localhost:4270';
const context=await browser.newContext({baseURL});
const page=await context.newPage();
const id='qa-'+randomBytes(6).toString('hex');
const auth=(cmd)=>execFileSync(process.execPath,['--import','tsx','scripts/auth.mjs',cmd,id],{stdio:'pipe'});
const click=name=>page.getByRole('button',{name,exact:true}).click();
page.setDefaultTimeout(6500);
let created=false;
try{
  const response=await page.goto('/login');
  assert.equal(response.headers()['x-z2-qa'],'1');
  auth('create-reviewer');created=true;
  const credential=JSON.parse(fs.readFileSync('.state/qa-auth-'+id+'.json'));
  const cdp=await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true,
  }});
  await page.locator('[name=login]').fill(id);
  await page.locator('[name=password]').fill(credential.password);
  await click('Continue');
  await page.locator('[name=confirm]').waitFor();
  const secret=await page.locator('details code').textContent();
  const totp=new TOTP({secret});
  const password=randomBytes(30).toString('base64url');
  await page.locator('[name=password]').fill(password);
  await page.locator('[name=confirm]').fill(password);
  await page.locator('[name=code]').fill(totp.generate());
  await click('Verify');
  await page.getByRole('checkbox').waitFor();
  const saved=await page.locator('form code').first().textContent();
  await page.getByRole('checkbox').check();
  await click('Continue');
  await page.waitForURL(baseURL+'/book');
  assert.equal((await api(context,'/api/floor?show=196')).status(),403);
  assert.equal((await api(context,'/api/floor/layouts?show=196')).status(),403);
  for(const path of ['/api/communications','/api/bookings/export','/api/bookings/payment','/api/bookings','/api/bookings/locks','/api/settings','/api/arrivals','/api/bookings/transfer','/api/admin/scam-reports','/api/admin/scam-reports/submit','/api/admin/verification-preview']){
    assert.equal((await api(context,path,{method:'POST',data:{},headers:{Origin:baseURL}})).status(),403,path);
  }
  for(const url of ['/bookings','/floor','/enquiries','/operations','/reports','/payments','/communications','/arrivals','/settings','/arrivals/manifest?show=196','/report-a-scam','/scam-reports','/verification']){
    await page.goto(url);await page.waitForURL(baseURL+'/book');
  }
  for(const path of ['/api/admin/scam-reports/evidence','/api/admin/scam-reports/export'])
    for(const method of ['GET','HEAD'])assert.equal((await api(context,path,{method})).status(),403);
  console.log('Reviewer denial at thirteen workspaces and protected APIs passed');
  await page.goto('/security');
  await click('Add passkey');
  await page.getByRole('button',{name:'Remove passkey',exact:true}).first().waitFor();
  await page.reload();
  await page.getByRole('button',{name:'Remove passkey',exact:true}).first().waitFor();
  console.log('Passkey added and persisted');
  await click('Sign out');
  await page.waitForURL(baseURL+'/login');
  await click('Use a passkey');
  await page.locator('[name=code]').waitFor();
  assert.equal((await api(context,'/api/floor?show=196')).status(),401);
  // Emulate a phone whose clock is one supported time step ahead.
  await page.locator('[name=code]').fill(totp.generate({timestamp:Date.now()+30000}));
  await click('Verify');
  await page.waitForURL(baseURL+'/book');
  console.log('Verified passkey plus mandatory TOTP');
  await page.goto('/security');
  await click('Sign out other devices');
  await click('Remove passkey');
  await click('Confirm removal');
  await page.getByText('No passkeys added yet.').waitFor();
  // A separate browser recovers access. Never persist or log any setup material.
  const other=await browser.newContext({baseURL});
  const recovery=await other.newPage();
  recovery.setDefaultTimeout(7000);
  await recovery.goto('/login');
  const press=name=>recovery.getByRole('button',{name,exact:true}).click();
  await recovery.locator('[name=login]').fill(id);
  await recovery.locator('[name=password]').fill(password);
  await press('Continue');
  await press('Use a recovery code');
  await recovery.locator('[name=code]').fill(saved);
  await press('Continue');
  await recovery.locator('[name=confirm]').waitFor();
  assert.equal((await api(context,'/api/floor?show=196')).status(),401);
  const next=await recovery.locator('details code').textContent();
  assert.ok(next && next!==secret);
  const changed=randomBytes(27).toString('base64url');
  await recovery.locator('[name=password]').fill(changed);
  await recovery.locator('[name=confirm]').fill(changed);
  await recovery.locator('[name=code]').fill(new TOTP({secret:next}).generate());
  await press('Verify');
  await recovery.getByRole('checkbox').waitFor();
  assert.ok(!(await recovery.locator('form code').allTextContents()).includes(saved));
  await recovery.getByRole('checkbox').check();
  await press('Continue');
  await recovery.waitForURL(baseURL+'/book');
  assert.equal((await api(other,'/api/floor?show=196')).status(),403);
  await page.goto('/login');
  await page.locator('[name=login]').fill(id);
  await page.locator('[name=password]').fill(changed);
  await click('Continue');
  await click('Use a recovery code');
  await page.locator('[name=code]').fill(saved);
  await click('Continue');
  await page.getByRole('alert').filter({hasText:'Check your recovery code'}).waitFor();
  console.log('Cross-device recovery, replacement factor, session revocation and spent-code rejection passed');
  auth('disable');created=false;
  assert.equal((await api(other,'/api/floor?show=196')).status(),401);
  await other.close();
  assert.equal((await api(context,'/api/floor?show=196')).status(),401);
  console.log('Removal, sign-out and reviewer revocation passed');
} catch(e){
  console.error('QA stopped',new URL(page.url()).pathname,e.name,e.stack.split('\n').filter(l=>l.includes('mjs:')).at(-1));
  process.exitCode=1;
} finally{
  if(created)auth('disable');
  await browser.close();
}
