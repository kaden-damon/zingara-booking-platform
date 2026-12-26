import {staffRequestAccess} from './auth';
import {expectInput} from './access';
import {requirePreview} from './scam-access';

export async function caseAccess(request:Request,permissions=false){
  const access=await staffRequestAccess(request);
  expectInput(!(access instanceof Response),'Staff operations are temporarily unavailable.',503);
  expectInput(access,'Sign in again.',401);
  if(!permissions)requirePreview(access);
  const params=new URL(request.url).searchParams;
  expectInput(params.getAll('dataset').every(d=>d==='preview'),'Preview only.',403);
  return access;
}

export async function boundedBytes(request:Request,limit:number){
  const size=Number(request.headers.get('content-length'));
  expectInput(Number.isSafeInteger(size)&&size>0&&size<=limit&&request.body,'Check the request size.',413);
  const buffer=new Uint8Array(size),reader=request.body.getReader();
  let offset=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if(offset+value.length>size){await reader.cancel();expectInput(false,'Check the request size.',413)}
    buffer.set(value,offset);offset+=value.length;
  }
  expectInput(offset===size,'The request was incomplete.');
  return buffer;
}

export async function caseInput(request:Request,limit=16000):Promise<Record<string,unknown>>{
  expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Check the request format.',415);
  const bytes=await boundedBytes(request,limit);
  let input;
  try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{input=null}
  expectInput(input&&typeof input==='object'&&!Array.isArray(input),'Please check the report.');
  expectInput(input.dataset===undefined||input.dataset==='preview','Preview only.',403);
  return input;
}
