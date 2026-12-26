import {
  ArrowUpRight,Armchair,BookOpen,Building2,CalendarDays,ChartNoAxesCombined,CircleAlert,
  ContactRound,FileClock,FileText,Gift,House,Inbox,Landmark,LifeBuoy,Mail,MailPlus,
  MessagesSquare,MonitorCog,NotebookTabs,PanelTop,ReceiptText,ScanLine,Search,Settings2,
  ShieldAlert,ShieldCheck,Star,Ticket,TicketCheck,TicketPlus,UserRoundPlus,WalletCards,Wrench,
  type LucideIcon
} from 'lucide-react';
import {reports} from './reports/navigation';
import type {Actor} from '../lib/common';

export type Destination={href:string;label:string;icon:LucideIcon;area:string};
const item=(href:string,label:string,icon:LucideIcon,area=label):Destination=>({href,label,icon,area});
const booking=item('/book','Guest booking',ArrowUpRight);
const mine=item('/book?mine=1','My bookings',Ticket,'Guest booking');
const messages=item('/communications?mine=1','My messages',Mail,'Communications');
const security=item('/security','Account security',ShieldCheck,'Security');

export function destinations(user:Actor,permitted:string[],analytics:boolean,path:string,personal:boolean,issues:boolean,ownBookings:boolean){
  const can=(href:string)=>permitted.includes(href);
  const owner=user.role==='owner',admin=owner&&user.id==='owner',staff=owner||permitted.length>0;
  const manage=can('/bookings');
  const guest=!staff||path==='/book'||path.startsWith('/book/')||['/find-booking','/report-a-scam','/communications/reviews/guest','/communications/reviews/published'].includes(path)||personal;
  const office=[
    item('/bookings','Bookings',NotebookTabs),item('/customers','Customers',ContactRound),
    item('/enquiries','Enquiries',Inbox),item('/quotes','Quotations',FileText,'Bookings'),
    item('/complimentary','Complimentary',Gift)
  ].filter(d=>can(d.href));
  if(manage)office.splice(office.length-1,0,item('/corporate','Corporate',Building2,'Bookings'));
  const venue=[item('/calendar','Calendar',CalendarDays),item('/floor','Floor Studio',Armchair),item('/arrivals','Arrivals',ScanLine)].filter(d=>can(d.href));
  const finance=[item('/reports','Reports',ChartNoAxesCombined),item('/payments/reconciliation','Reconciliation',Landmark),
    item('/payments/accounts','Accounts',ReceiptText,'Payments')].filter(d=>can(d.href));
  if(owner)finance.push(item('/payments/reviews','Cancellation reviews',WalletCards,'Payments'));
  const team=[item('/communications','Communications',MessagesSquare),item('/issues','Staff issues',LifeBuoy),item('/training','Academy',BookOpen)].filter(d=>can(d.href));
  if(can('/payments/accounts')||manage||can('/floor'))team.push(item('/communications/operations','Operational notices',Inbox,'Communications'));
  if(can('/issues'))team.push(item('/communications?issues=1','Issue resolutions',Inbox,'Communications'));
  const platform=[
    ...(admin?[item('/operations','Platform Operations',MonitorCog)]:[]),
    ...(owner?[item('/settings','Settings',Settings2)]:[]),
    ...[item('/audit','Audit Trail',FileClock),item('/verification','Verification',TicketCheck),item('/scam-reports','Scam Reports',ShieldAlert)].filter(d=>can(d.href))
  ];
  const bookings=[mine,item('/find-booking','Find a booking',Search,'Guest booking')];
  const inbox=[messages,item('/communications/reviews/guest','My reviews',Star,'Communications'),
    item('/communications/reviews/published','Published reviews',Star,'Communications')];
  const personalTools=can('/verification')?[item('/report-a-scam','Report a Scam',CircleAlert),security]:[security];
  const groups=guest?[
    {label:'Book',items:[{...booking,label:'Book your evening',icon:TicketPlus}]},
    {label:'My bookings',items:bookings},
    {label:'My messages',items:inbox},
    ...(staff?[{label:'Workspace',items:[item('/','Workspace',PanelTop,'Home')]}]:[])
  ]:[
    {label:'Home',items:owner?[item('/','Home',House)]:[]},
    {label:'Box Office',items:office},{label:'Performances',items:venue},
    {label:'Reporting & finance',items:finance},{label:'Team',items:team},
    {label:'Platform',items:platform}
  ];
  const actions=[
    ...(manage?[item('/bookings/new','New booking',TicketPlus,'Bookings'),item('/customers?id=new','New customer',UserRoundPlus,'Customers')]:[]),
    ...(can('/communications')?[item('/communications/compose','Compose message',MailPlus,'Communications')]:[]),
    ...(manage&&can('/communications')?[item('/communications/daily','Daily booking review',CalendarDays,'Communications')]:[]),
    ...(analytics&&can('/reports')?reports.slice(1).map(report=>item(report.href,report.ariaLabel??'Review report',ChartNoAxesCombined,'Reports')):[]),
    ...(admin?[item('/operations/maintenance','Maintenance',Wrench,'Platform Operations'),item('/settings/promotions','Promotions',Ticket,'Settings')]:[])
  ];
  const account=guest?personalTools:[booking,...bookings,...inbox,...personalTools];
  const current=issues?'/communications?issues=1':personal?messages.href:ownBookings||path.startsWith('/book/')?mine.href:path;
  return {groups:groups.filter(g=>g.items.length),actions:guest?[]:actions,account,guest,current};
}
