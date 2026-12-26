import {requestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {websiteConversion} from '../../../../lib/website-conversion';

const headers={'Cache-Control':'private, no-store'};

export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401,headers});
  try{
    const params=new URL(request.url).searchParams;
    expectInput(new Set(params.keys()).size===params.size,'Check the report filters.');
    return Response.json(websiteConversion(access,Object.fromEntries(params)),{headers});
  }catch(error){
    const response=failure(error);
    response.headers.set('Cache-Control',headers['Cache-Control']);
    return response;
  }
}
