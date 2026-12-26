import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
const parallel=existsSync('.state/isolated-qa')||process.env.Z2_SIDE_BY_SIDE==='1';
export const browserOptions={headless:true,channel:'chrome',
  args:parallel?['--host-resolver-rules=MAP localhost:4270 127.0.0.1:4289','--no-proxy-server']:[]};
export async function api(context,path,options={}){
  assert.equal(process.env.Z2_QA,'1');
  assert.match(path,/^\/api\//);
  const response=await context.request.fetch((parallel?'http://localhost:4289':'http://localhost:4270')+path,
    {...options,maxRedirects:0,headers:{...options.headers,host:'localhost:4270'}});
  if(response.status()!==403)assert.equal(response.headers()['x-z2-qa'],'1','Expected isolated QA response');
  return response;
}
// Playwright's Node request client does not inherit Chrome host mapping.
// Send interrupted attempts only to the same QA listener used by the browser.
export function forward(route){
  const req=route.request(),url=new URL(req.url());
  assert.equal(url.origin,'http://localhost:4270');
  assert.equal(req.method(),'POST');
  return api(req.frame().page().context(),url.pathname+url.search,{
    method:'POST',data:req.postDataJSON(),headers:{origin:url.origin}
  });
}
