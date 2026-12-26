import {AuthError,staffRequestAccess} from '../../../../lib/auth';
import {FloorError} from '../../../../lib/floor-store';
import {layouts,previewLayout,saveLayout} from '../../../../lib/floor-layouts';

const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});

async function handle(request:Request) {
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return reply({error:'Sign in again to view layouts.'},401);
  const {user,check}=access;
  try {
    if(request.method==='GET'){
      const params=new URL(request.url).searchParams;
      const show=Number(params.get('show'));
      if(!Number.isSafeInteger(show))throw new FloorError('Choose a performance.');
      const id=params.get('id');
      return reply(id?previewLayout(user,show,{id,revision:Number(params.get('revision'))}):layouts(user,show));
    }
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return reply({error:'Use a JSON layout change.'},415);
    const data=await request.json().catch(()=>null);
    check();
    return reply(saveLayout(user,data,check));
  } catch(error){
    if(error instanceof FloorError || error instanceof AuthError)return reply({error:error.message},error.status);
    return reply({error:'Layouts are unavailable. Try again.'},503);
  }
}
export {handle as GET,handle as POST};
