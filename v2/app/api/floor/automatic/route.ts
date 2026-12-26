import {setImmediate} from 'node:timers/promises';
import {after} from 'next/server';
import {staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {automaticStatus,controlAssignment,processAssignmentBatch} from '../../../../lib/floor-automatic';
import {FloorError} from '../../../../lib/floor-store';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
async function handle(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return reply({error:'Sign in again to manage automatic placement.'},401);
  try{
    if(request.method==='GET')return reply(automaticStatus(access,Number(new URL(request.url).searchParams.get('show'))));
    expectInput(request.headers.get('content-type')?.split(';')[0]==='application/json','Use a JSON request.',415);
    const body=await request.json().catch(()=>null);
    const {status,replay}=controlAssignment(access,body);
    if(!replay&&(body.action==='resume'||body.action==='continue')&&status.active&&status.job&&status.job.processed<status.job.total){
      const {show,job}=status;
      after(async()=>{
        for(let n=0;n<20;n++){
          if(!processAssignmentBatch(show,job.id))break;
          await setImmediate();
        }
      });
    }
    return reply(status);
  }catch(error){
    if(error instanceof FloorError)return reply({error:error.message},error.status);
    return failure(error);
  }
}
export {handle as GET,handle as POST};
