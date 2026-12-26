import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {detectStaffIssueMediaType,isStaffIssueMediaType,sanitizeStaffIssueFilename,staffIssueMediaMaxFileSize,staffIssueMediaMaxFiles,staffIssueMediaMaxTotalSize,
  validateStaffIssueMediaContent,type StaffIssueMediaType} from '@/lib/staffIssueMedia';
import {expectInput,RequestError} from './access';

export const mediaDigest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
export function assertIssueRoom(files:{size:number}[],size:number){
  expectInput(files.length<staffIssueMediaMaxFiles,'Up to five attachments per issue.',409);
  expectInput(files.reduce((n,file)=>n+file.size,size)<=staffIssueMediaMaxTotalSize,'Up to 50 MB per issue.',409);
}
const invalidVideo='Choose a complete MP4 or MOV file with a video track.';

// The release signature check alone accepts any ISO file with an ftyp box,
// including still photos. Walk bounded container headers, never decode video
// on the server or follow media references.
function checkVideo(bytes:Uint8Array){
  const data=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let remaining=16384;
  function boxes(start:number,end:number,visit:(name:string,body:number,limit:number)=>void){
    for(let pos=start;pos<end;){
      expectInput(--remaining>=0&&pos+8<=end,invalidVideo);
      let size=data.readUInt32BE(pos),header=8;
      const name=data.toString('latin1',pos+4,pos+8);
      if(size===1){
        expectInput(pos+16<=end&&data.readUInt32BE(pos+8)===0,invalidVideo);
        size=data.readUInt32BE(pos+12);header=16;
      }else if(size===0)size=end-pos;
      expectInput(size>=header&&size<=end-pos,invalidVideo);
      visit(name,pos+header,pos+size);
      pos+=size;
    }
  }
  let format=false,payload=false,video=false;
  boxes(0,data.length,(box,start,end)=>{
    if(box==='ftyp'){
      const brand=data.toString('latin1',start,start+4);
      expectInput(!format&&end-start>=8&&/^(?:qt  |isom|iso[2-9]|mp4[12]|M4V |avc1|dash)$/i.test(brand),invalidVideo);
      format=true;
    }
    if(box==='mdat'&&end>start)payload=true;
    if(box==='moov')boxes(start,end,(child,a,b)=>{
      if(child!=='trak')return;
      boxes(a,b,(track,c,d)=>{
        if(track!=='mdia')return;
        let handler=false,samples=false;
        boxes(c,d,(media,e,f)=>{
          if(media==='hdlr'&&f-e>=24&&data.toString('latin1',e+8,e+12)==='vide')handler=true;
          if(media==='minf')boxes(e,f,(info,g,h)=>{
            if(info==='stbl')boxes(g,h,(table,i,j)=>{
              if(table==='stsd'&&j-i>=8&&data.readUInt32BE(i+4)>0){
                boxes(i+8,j,(_,k,l)=>{if(l-k>=78&&data.readUInt16BE(k+24)>0&&data.readUInt16BE(k+26)>0)samples=true;});
              }
            });
          });
        });
        if(handler&&samples)video=true;
      });
    });
  });
  expectInput(format&&payload&&video,invalidVideo);
}

const extension={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/quicktime':'mov'};
export function issueFilename(name:string,type:StaffIssueMediaType){
  // The original filename is display metadata, never a path or a trusted extension.
  const clean=sanitizeStaffIssueFilename(name).replace(/[<>"'`*:|?\u202a-\u202e\u2066-\u2069]/g,'-')
    .replace(/^\.+/,'').replace(/[. ]+$/,'').trim();
  const base=Array.from(clean.replace(/\.[^.]+$/,'')).slice(0,170).join('')||'attachment';
  return base+'.'+extension[type];
}

export async function prepareIssueMedia(bytes:Uint8Array,declared:string,name:string){
  expectInput(bytes.length>0&&bytes.length<=staffIssueMediaMaxFileSize,'Each attachment must be 25 MB or smaller.',413);
  expectInput(isStaffIssueMediaType(declared),'Use JPEG, PNG, WebP, MP4 or MOV files only.');
  const error=validateStaffIssueMediaContent(bytes,declared);
  expectInput(!error,error??'Check the file type.');
  const type=detectStaffIssueMediaType(bytes)!;
  let preview:Buffer|null=null;
  if(type.startsWith('video/'))checkVideo(bytes);
  else{
    try{
      // Keep the same single-image and pixel bounds as the original private PNG preview.
      const input=sharp(bytes,{limitInputPixels:12_000_000,failOn:'warning',animated:false});
      const meta=await input.metadata();
      if(!meta.width||!meta.height||meta.width>6000||meta.height>6000||(meta.pages??1)>1)throw new Error();
      preview=await input.rotate().resize({width:1800,height:1800,fit:'inside',withoutEnlargement:true})
        .png().timeout({seconds:5}).toBuffer();
    }catch{throw new RequestError('Choose one valid image up to 12 megapixels and 6000 pixels on each side.')}
  }
  return {type,filename:issueFilename(name,type),preview,previewDigest:preview?mediaDigest(preview):null};
}

export type IssueFile={type:StaffIssueMediaType;bytes:Uint8Array<ArrayBuffer>;filename:string};
export function issueRange(size:number,range:string){
  const match=/^bytes=(\d*)-(\d*)$/.exec(range);
  const start=match?.[1]?Number(match[1]):Math.max(0,size-Number(match?.[2]));
  const end=match?.[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(!match||!Number.isSafeInteger(start)||start>end){
    return new Response(null,{status:416,headers:{'Cache-Control':'private, no-store',
      'Accept-Ranges':'bytes','Content-Range':'bytes */'+size}});
  }
  return {start,end};
}
export function issueMediaResponse(file:IssueFile,inline:boolean,range:string|null){
  const {bytes,type,filename}=file;
  const size=bytes.length;
  const encoded=encodeURIComponent(filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
  const headers=new Headers({'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin','Content-Disposition':inline?'inline':
      'attachment; filename="issue.'+extension[type]+'"; filename*=UTF-8\'\''+encoded});
  headers.set('Accept-Ranges','bytes');
  if(range!==null){
    const bounds=issueRange(size,range);
    if(bounds instanceof Response)return bounds;
    const {start,end}=bounds;
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
    headers.set('Content-Length',String(end-start+1));
    return new Response(bytes.subarray(start,end+1),{status:206,headers});
  }
  headers.set('Content-Length',String(size));
  return new Response(bytes,{headers});
}
