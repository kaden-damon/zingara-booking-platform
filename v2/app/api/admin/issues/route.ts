import {requestAccess,staffRequestAccess} from '../../../../lib/auth';
import {expectInput,failure} from '../../../../lib/access';
import {staffIssueMediaMaxFileSize} from '@/lib/staffIssueMedia';
import {updateIssue,addIssueMedia,serveIssueMedia,issueUploadAccess} from '../../../../lib/issues';
import {boundedBytes} from '../../../../lib/request-size';

async function write(request:Request){
  const access=await staffRequestAccess(request);
  if(access instanceof Response)return access;
  if(!access)return new Response(null,{status:401});
  try{
    const query=new URL(request.url).searchParams;
    if(request.method==='POST'&&query.get('upload')==='true'){
      expectInput(query.size===2&&query.has('id'),'Choose a report.');
      const item=issueUploadAccess(access,query.get('id'));
      const revision=request.headers.get('x-issue-revision');
      expectInput(revision===null||revision===String(item.revision),'Review the latest issue before attaching files.',409);
      let name='';
      try{name=decodeURIComponent(request.headers.get('x-file-name')??'issue')}catch{ /* reject malformed names */ }
      expectInput(name.trim()&&name.length<=1024,'Check the attachment filename.');
      const bytes=await boundedBytes(request,staffIssueMediaMaxFileSize);
      const type=request.headers.get('content-type')?.split(';')[0].trim()??'';
      return Response.json(await addIssueMedia(access,item.id,bytes,type,name,item.revision));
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
    const mode=(['preview','attachment','image'] as const).find(key=>q.has(key));
    expectInput(q.size===2&&q.has('id')&&mode,'Choose an attachment.',404);
    return serveIssueMedia(access,q.get('id')!,q.get(mode)!,mode,request.headers.get('range'));
  }catch(error){return failure(error)}
}
