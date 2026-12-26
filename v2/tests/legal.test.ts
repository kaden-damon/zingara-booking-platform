import assert from 'node:assert/strict';
import test from 'node:test';
import {getRoyalDecree,paymentBrandDisclosure,royalDecrees} from '@/lib/royalDecrees';
import {expectedLegal,legalDigest} from './legal.browser.mjs';

test('the nine Legal Centre destinations preserve every release heading, summary, paragraph, list and order',()=>{
  assert.deepEqual(royalDecrees.map(item=>item.slug),expectedLegal.map(([slug])=>slug));
  for (const [slug,name,expected] of expectedLegal) {
    const policy=getRoyalDecree(slug);
    assert.ok(policy);
    assert.equal(policy.title,name);
    assert.equal(policy.href,'/royal-decrees/'+slug);
    const {title,summary,sections}=policy;
    assert.equal(legalDigest({title,summary,sections:sections.map(({heading,body,items})=>({heading,body,items}))}),expected,slug);
  }
  assert.equal(paymentBrandDisclosure,'Online payments are processed securely by PayFast by Network with supported Visa, Mastercard, Apple Pay, Samsung Pay, Verified by Visa and Mastercard SecureCode flows.');
});

test('only verified document slugs resolve to a legal policy',()=>{
  for (const candidate of ['','all','terms','unknown','__proto__','../security','security/','https://example.invalid','/royal-decrees/security']) {
    assert.equal(getRoyalDecree(candidate),null);
  }
});
