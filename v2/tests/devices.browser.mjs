import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {TOTP} from 'otpauth';
import assert from 'node:assert/strict';

assert.equal(process.env.Z2_QA,'1');
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const browser=await chromium.launch({headless:true,channel:'chrome'});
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
  await page.getByRole('checkbox').check();
  await click('Continue');
  await page.waitForURL(baseURL+'/book');
  assert.equal((await context.request.get('/api/floor?show=196')).status(),403);
  for(const url of ['/bookings','/floor','/enquiries','/operations']){
    await page.goto(url);await page.waitForURL(baseURL+'/book');
  }
  console.log('Reviewer denial at four pages and Floor API passed');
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
  assert.equal((await context.request.get('/api/floor?show=196')).status(),401);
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
  auth('disable');created=false;
  assert.equal((await context.request.get('/api/floor?show=196')).status(),401);
  console.log('Removal, sign-out and reviewer revocation passed');
} catch(e){
  console.error('QA stopped',new URL(page.url()).pathname,e.message.slice(0,220),e.stack.split('\n').filter(l=>l.includes('mjs:')).at(-1));
  process.exitCode=1;
} finally{
  if(created)auth('disable');
  await browser.close();
}
