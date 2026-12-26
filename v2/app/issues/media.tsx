'use client';
import {useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import {formatStaffIssueFileSize,staffIssueAllowedMediaTypes,staffIssueMediaMaxFileSize,
  staffIssueMediaMaxTotalSize,staffIssueMediaMaxFiles,validateStaffIssueAttachmentDescriptors} from '@/lib/staffIssueMedia';
import type {issueDesk} from '../../lib/issues';
import s from '../desk.module.css';

type Desk=ReturnType<typeof issueDesk>;
type Selection={files:File[];disabled:boolean;item?:Desk['item'];change:(files:File[])=>void};
function invalid(files:File[],item:Desk['item']|undefined){
  const error=validateStaffIssueAttachmentDescriptors(files.map((f,i)=>({
    clientId:String(i),originalFilename:f.name,mimeType:f.type,fileSize:f.size,
  })));
  if(error)return error;
  if(item&&files.length>item.availableFiles)return 'Up to five attachments per issue.';
  if(item&&files.reduce((sum,f)=>sum+f.size,0)>item.availableBytes)return 'Up to 50 MB per issue.';
  return '';
}

function Thumbnail({file}:{file:File}){
  const ref=useRef<HTMLImageElement>(null);
  useEffect(()=>{
    if(!ref.current)return;
    const url=URL.createObjectURL(file);
    ref.current.src=url;
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  // Local selection only. No upload or remote image optimisation before submission.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt="" width={52} height={40} style={{objectFit:'contain'}}/>;
}
export function IssuePicker({files,item,disabled,change}:Selection){
  const [error,fail]=useState('');
  const remaining=(item?.availableFiles??staffIssueMediaMaxFiles)-files.length;
  return <div className={s.form}>
    <label>Private attachments<input type="file" accept={staffIssueAllowedMediaTypes.join(',')+',.mov'} multiple
      className="field" disabled={disabled||!remaining} style={{maxWidth:'100%'}}
      onChange={event=>{
        const next=[...files,...Array.from(event.currentTarget.files??[])];
        event.currentTarget.value='';
        const message=invalid(next,item);
        fail(message);
        if(!message)change(next);
      }}/></label>
    <small>JPEG, PNG, WebP, MP4 or MOV · {staffIssueMediaMaxFiles} files · {formatStaffIssueFileSize(staffIssueMediaMaxFileSize)} each · {formatStaffIssueFileSize(staffIssueMediaMaxTotalSize)} total</small>
    {files.map((file,i)=><div className={s.actions} key={i}>
      {file.type.startsWith('image/')?<Thumbnail file={file}/>:<span className={s.pill}>Video</span>}
      <small>{file.name} · {formatStaffIssueFileSize(file.size)}</small>
      <button className="secondary" type="button" disabled={disabled} aria-label={'Remove '+file.name}
        onClick={()=>{fail('');change(files.filter((_,index)=>index!==i));}}>Remove</button>
    </div>)}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

export async function sendAttachments(route:string,id:string,revision:number,files:File[]){
  const failures:{file:File;message:string}[]=[];
  for(const file of files){
    try{
      const response=await fetch(route+'?upload=true&id='+encodeURIComponent(id),{method:'POST',body:file,
        headers:{'Content-Type':file.type,'X-File-Name':encodeURIComponent(file.name),'X-Issue-Revision':String(revision)}});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result?.id)failures.push({file,message:result?.error??'Check your access and try again.'});
    }catch{
      // A lost reply may follow a committed upload. A retry reuses its original digest.
      failures.push({file,message:'Connection lost. Try again.'});
    }
  }
  return failures;
}

export function IssueAttachment({id,file}:{id:string;file:Desk['evidence'][number]}){
  const [open,show]=useState(false),[error,fail]=useState(false);
  const path='/api/admin/issues?id='+id+'&';
  const preview=path+'preview='+file.id;
  const image=file.type.startsWith('image/');
  return <div className={s.form}>
    <div className={s.actions}>
      <button type="button" aria-expanded={open} aria-label={(open?'Close preview ':'Preview ')+file.filename}
        className="secondary" onClick={()=>{fail(false);show(!open);}}>{open?'Close preview':'Preview'}</button>
      <a className={s.link} aria-label={'Download '+file.filename} href={path+(file.original?'attachment=':'image=')+file.id}>
        <span style={{overflowWrap:'anywhere'}}>{file.filename} ↓</span>
      </a>
      <small>{formatStaffIssueFileSize(file.size)}{!file.original&&' · Saved preview only'}</small>
    </div>
    {open&&(error?<p role="alert">Preview unavailable. Check your access or download the attachment.</p>:image?
      <Image unoptimized src={preview} width={480} height={280} style={{width:'100%',height:'auto'}}
        alt={file.filename} onError={()=>fail(true)}/>:
      <video controls preload="metadata" style={{width:'100%',maxHeight:'50vh'}} aria-label={file.filename}
        onError={()=>fail(true)} src={preview}/>)}
  </div>;
}
