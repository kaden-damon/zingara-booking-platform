import {expectInput} from './access';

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
