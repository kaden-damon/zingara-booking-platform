import {requestAccess} from '../../../../lib/auth';
import {mailbox} from '../../../../lib/communications';
import {activityDesk} from '../../../../lib/communications-activity';
import {operationalAccess} from '../../../../lib/communications-operational';
import {venues} from '../../../../lib/common';
import {issueNotifications} from '../../../../lib/communications-issues';
import {staffAuthority} from '../../../../lib/staff';
import {staffMaintenance} from '../../../../lib/maintenance';

// Opened on demand. Reuse the personal inbox and issue recipient checks. Never
// send message bodies, addresses, queue details or the staff-wide mailbox.
export async function GET(request:Request){
  const access=await requestAccess();
  if(!access)return new Response(null,{status:401});
  const {user}=access;
  const messages=mailbox(user,{},true).rows.map(row=>({
    title:String(row.subject||'Booking message'),at:Number(row.processed),
    href:'/communications?mine=1&id='+row.id,source:'My messages'
  }));
  const staff=new URL(request.url).searchParams.get('staff')==='1'&&!staffMaintenance(user)?.enabled;
  const operational=staff&&operationalAccess(user);
  const activity=operational?activityDesk(user):null;
  const recent=activity?.items.map(row=>({
    title:row.title,at:row.at,source:venues[row.venue],unread:!row.read,
    href:row.link||'/communications/operations'
  }))??[];
  const resolutions=staff&&!!staffAuthority(user)?.venues.length;
  const issues=resolutions?issueNotifications(user,{}).notices.map(row=>({
    title:row.subject,at:Date.parse(row.at),source:'Issue resolutions',
    href:'/issues?id='+encodeURIComponent(row.issue)+'#report'
  })):[];
  access.check();
  return Response.json({
    operational,resolutions,unread:activity?.unread,
    items:[...recent,...issues,...messages].sort((a,b)=>b.at-a.at).slice(0,8)
  },{headers:{'Cache-Control':'private, no-store'}});
}
