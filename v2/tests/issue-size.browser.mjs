import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {api} from './qa-browser.mjs';

// Exercise Next's real streaming boundary using a self-contained 16px movie
// with a legal ISO "free" atom for the unused bytes. Never record a screen.
export async function issueSizeCheck(page,qa){
  assert.equal(process.env.Z2_QA,'1');
  const route='/api/admin/issues';
  const headers={origin:'http://localhost:4270'};
  const context=page.context();
  const created=await api(context,route,{method:'POST',headers,data:{title:'Fictional upload bounds',
    description:'Private synthetic media size verification.',category:'tickets_qr',venue:'cape-town',
    priority:'normal',request:randomUUID()}});
  assert.equal(created.status(),200);
  const {id}=await created.json();
  assert.match(id,/^[a-f0-9-]{36}$/i);
  const fileBytes=25*1024*1024;
  const sample=readFileSync(new URL('./issues-sample.mp4',import.meta.url));
  const payload=Buffer.alloc(fileBytes);
  sample.copy(payload);
  payload.writeUInt32BE(fileBytes-sample.length,sample.length);
  payload.write('free',sample.length+4);
  const upload=async (name,data)=>api(context,route+'?upload=true&id='+id,{method:'POST',data,
    headers:{...headers,'Content-Type':'video/mp4','x-file-name':name,'x-issue-revision':'1'}});
  let key;
  for(let i=0;i<2;i++){
    payload[fileBytes-1]=i;
    const result=await upload('clip-'+i+'.mp4',payload);
    assert.equal(result.status(),200);
    key=(await result.json()).id;
  }
  assert.equal((await upload('clip-1.mp4',payload)).status(),200);
  assert.equal((await upload('full.mp4',sample)).status(),409);
  const check=qa.prepare('SELECT count(*) n,sum(length(original)) size FROM issue_media WHERE issue=?').get(id);
  assert.deepEqual([check.n,check.size],[2,2*fileBytes]);
  const read=await api(context,route+'?id='+id+'&preview='+key,{headers:{Range:'bytes=-16'}});
  assert.equal(read.status(),206);
  assert.equal(read.headers()['content-range'],'bytes '+(fileBytes-16)+'-'+(fileBytes-1)+'/'+fileBytes);
  assert.ok((await read.body()).equals(payload.subarray(fileBytes-16)));
  console.log('Staff issue size passed. Two 25 MiB uploads, bounded byte range, idempotent replay, 50 MiB aggregate refusal.');
}
