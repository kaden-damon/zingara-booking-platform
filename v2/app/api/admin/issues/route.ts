import {requestAccess,staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {updateIssue,addIssueImage,issueImage} from '../../../../lib/issues';

async function write(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const query=new URL(request.url).searchParams;
    if(request.method==='POST'&&query.get('upload')==='true'){
      const image=new Uint8Array(await request.arrayBuffer());
      return Response.json(await addIssueImage(access,query.get('id'),image,request.headers.get('content-type')??''));
    }
    const body=await request.json().catch(()=>null);
    expectInput(body&&typeof body==='object'&&!Array.isArray(body),'Check the issue details.');
    return Response.json(updateIssue(access,body,request.method==='PATCH'));
  }catch(error){return failure(error)}
}
export const PATCH=write;
export const POST=write;
export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  try{
    const q=new URL(request.url).searchParams;
    return new Response(issueImage(access,q.get('id')??'',q.get('image')??''),{headers:{
      'Content-Type':'image/png','Cache-Control':'private, no-store','Content-Disposition':'attachment; filename="issue.png"'}});
  }catch(error){return failure(error)}
}
