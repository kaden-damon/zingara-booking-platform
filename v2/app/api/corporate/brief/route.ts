import {toBuffer} from 'qrcode';
import {requestAccess} from '../../../../lib/auth';
import {failure,expectInput} from '../../../../lib/access';
import {briefFile,corporateCode} from '../../../../lib/corporate-brief';

const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){
  try{
    const access=await requestAccess();
    if(!access)return new Response(null,{headers,status:401});
    const params=new URL(request.url).searchParams;
    const ref=params.get('ref'),document=params.get('document'),ticket=params.get('ticket');
    expectInput(params.size===2&&ref&&/^ZNG-(?:[A-Z0-9]{6}|[A-F0-9]{8})$/.test(ref),'Check the link.');
    if(ticket&&/^[1-9]\d*$/.test(ticket)){
      const pass=corporateCode(access,ref,Number(ticket));
      const image=await toBuffer(pass,{width:400,margin:4});
      expectInput(pass===corporateCode(access,ref,Number(ticket)),'Ticket changed.',409);
      return new Response(new Uint8Array(image),{headers:{...headers,'Content-Type':'image/png'}});
    }
    expectInput(document,'Choose a document.');
    const pdf=briefFile(access,ref,document);
    return new Response(new Uint8Array(pdf),{headers:{...headers,'Content-Type':'application/pdf',
      'Content-Disposition':'attachment; filename="'+ref+'-'+document+'.pdf"'}});
  }catch(error){return failure(error)}
}
