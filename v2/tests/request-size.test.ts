import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteByteLimit} from '../lib/quote-size';
import {boundedBytes} from '../lib/request-size';

function post(body:string,length?:string){
  return new Request('http://localhost:4289/api/quotes',{method:'POST',body,
    headers:length===undefined?{}:{'Content-Length':length}});
}
test('large quotation descriptions stay within the quotation-only UTF-8 allowance',async()=>{
  const data=JSON.stringify({lines:Array.from({length:100},()=>({description:'餐'.repeat(2000)}))});
  const length=String(Buffer.byteLength(data));
  assert.equal(new TextDecoder().decode(await boundedBytes(post(data,length),quoteByteLimit)),data);
  await assert.rejects(boundedBytes(post(data,length),131072),{status:413});
  await assert.rejects(boundedBytes(post(data,String(data.length)),quoteByteLimit),{status:413});
});
test('request byte reader refuses short, missing, invalid and oversized lengths',async()=>{
  for(const length of [undefined,'-1','0','1.2','abc',String(quoteByteLimit+1)]){
    await assert.rejects(boundedBytes(post('{}',length),quoteByteLimit),{status:413});
  }
  await assert.rejects(boundedBytes(post('{}','3'),quoteByteLimit),{status:400});
  await assert.rejects(boundedBytes(post('{}','1'),quoteByteLimit),{status:413});
});
