import {rawAccess} from '../../../lib/auth';
import {failure} from '../../../lib/access';
import {acceptTerms} from '../../../lib/staff';

export async function POST(request:Request){
  const access=await rawAccess();
  if(!access)return new Response(null,{status:401});
  try{return Response.json(acceptTerms(access,await request.json().catch(()=>null)))}
  catch(error){return failure(error)}
}
