import {AuthError,requestAccess} from '../../../lib/auth';
import {atomic,audit,db} from '../../../lib/db';
export async function POST(request:Request){
  const access=await requestAccess();
  if(!access) return new Response(null,{status:401});
  const {user,check}=access;
  const data=await request.json().catch(()=>null);
  try {
    if(data?.action==='theme' && ['light','dark'].includes(data.theme)){
      atomic(()=>{
        db().prepare('INSERT INTO preferences VALUES(?,?) ON CONFLICT(actor) DO UPDATE SET theme=excluded.theme').run(user.id,data.theme);
      },check);
      return Response.json({theme:data.theme});
    }
    if(data?.action==='feedback' && typeof data.message==='string' && data.message.trim() && data.message.length<=2000 &&
        ['Home','Academy','Staff issues','Reconciliation','Audit Trail','Calendar','Customers','Complimentary','Bookings','Enquiries','Security','Guest booking','Reports','Communications','Payments','Settings','Arrivals','Floor Studio','Platform Operations','Verification','Scam Reports','Report a Scam'].includes(data.area) &&
        typeof data.id==='string' && /^[a-f0-9-]{36}$/.test(data.id)){
      const accepted=atomic(()=>{
        const saved=db().prepare('INSERT INTO feedback(id,actor,area,message) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING')
          .run(data.id,user.id,data.area,data.message.trim());
        if(saved.changes) audit(user.id,'feedback.create',data.id,{area:data.area});
        else return !!db().prepare('SELECT id FROM feedback WHERE id=? AND actor=? AND area=? AND message=?').get(data.id,user.id,data.area,data.message.trim());
        return true;
      },check);
      return Response.json({accepted},{status:accepted?200:409});
    }
    return new Response(null,{status:400});
  } catch(error) {
    if(error instanceof AuthError) return new Response(null,{status:error.status});
    throw error;
  }
}
