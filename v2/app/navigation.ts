import {
  Activity,ArrowUpRight,Armchair,BadgePercent,Bell,BookOpen,Building2,CalendarDays,ChartNoAxesCombined,
  CircleAlert,ContactRound,FileClock,FileText,Fingerprint,Gift,House,Inbox,KeyRound,Landmark,LifeBuoy,Mail,
  MailPlus,MessagesSquare,MonitorCog,NotebookTabs,PanelTop,ReceiptText,ScanLine,Search,Settings,
  ShieldAlert,ShieldCheck,Star,Ticket,TicketCheck,TicketPercent,TicketPlus,UserRoundCog,UserRoundPlus,
  WalletCards,Wrench,type LucideIcon
} from 'lucide-react';
import type {Actor} from '../lib/common';

export type Destination={href:string;label:string;icon:LucideIcon;area:string;group?:string;keywords?:string};
export type Group={label:string;icon:LucideIcon;items:Destination[]};
export type Section={label:string;links:(Destination|Group)[]};
export type MenuAccess={directSave?:boolean;support?:boolean;seatingDemo?:boolean;permitted:string[];analytics:boolean;accounts:boolean;operational:boolean;notices:boolean;secret:boolean;packages:boolean};
const item=(href:string,label:string,icon:LucideIcon,area=label,keywords?:string):Destination=>({href,label,icon,area,keywords});
export const supportLinks=[
  item('/contact','Contact Box Office',LifeBuoy,'Support'),
  item('/verify','Verify a booking',TicketCheck,'Support'),
  item('/report-a-scam','Report a Scam',ShieldAlert,'Support')
];
export const supportSection:Section={label:'Support',links:supportLinks};
const booking=item('/book','Book',ArrowUpRight,'Guest booking');
const mine=item('/book?mine=1','My bookings',Ticket,'Guest booking');
const messages=item('/communications?mine=1','My messages',Mail,'Communications');
const security=item('/security','Account security',ShieldCheck,'Security');
const windows=item('/settings','Booking windows',CalendarDays,'Settings');
const reports:Group={label:'Reports',icon:ChartNoAxesCombined,items:[
  item('/reports','Booking report',NotebookTabs,'Reports'),
  item('/reports/tickets','Ticket sales',Ticket,'Reports'),
  item('/reports/financial','Box Office financials',ReceiptText,'Reports'),
  item('/reports/daily','Daily analytics',CalendarDays,'Reports'),
  item('/reports/management','Management analytics',ChartNoAxesCombined,'Reports'),
  item('/reports/forecast','Management forecast',Activity,'Reports'),
  item('/reports/failures','Failures & recovery',CircleAlert,'Reports'),
  item('/communications/reviews/report','Review report',Star,'Reports')
]};

export function destinations(user:Actor,access:MenuAccess,path:string,params:Pick<URLSearchParams,'get'|'has'>,hash:string){
  const {permitted,analytics,accounts,operational,notices,secret,packages}=access;
  const can=(href:string)=>permitted.includes(href);
  const owner=user.role==='owner',admin=owner&&user.id==='owner',staff=owner||permitted.length>0;
  const manage=can('/bookings'),communicate=can('/communications');
  const issues=path==='/communications'&&params.get('issues')==='1';
  const personal=path==='/communications'&&!issues&&params.get('mine')==='1';
  const guest=!staff||(path==='/security'&&params.get('guest')==='1')||path==='/book'||path.startsWith('/book/')||personal||
    ['/find-booking','/contact','/verify','/report-a-scam','/communications/reviews/guest','/communications/feedback/guest','/communications/reviews/published'].includes(path);
  const guestSecurity={...security,href:'/security?guest=1'};
  const home=owner?'/':permitted[0]??'/book';
  const purchases=[mine,item('/find-booking','Find a booking',Search,'Guest booking')];
  const inbox=[messages,item('/communications/reviews/guest','My reviews',Star,'Communications')];
  const safety=can('/verification')?[item('/report-a-scam','Report a Scam',CircleAlert)]:[];
  const settings:Group={label:'Settings',icon:Settings,items:[
    ...(owner?[windows]:[]),
    ...(admin?[item('/settings#family-rate','Friends & Family',TicketPercent,'Settings')]:[]),
    ...(owner?[item('/settings#experience','Guest experience',KeyRound,'Settings'),
      item('/settings#sessions','Access & sessions',Fingerprint,'Settings')]:[]),
    ...(admin?[item('/settings#scam-access','Scam Reports access',ShieldAlert,'Settings'),
      item('/settings#staff','Staff assignments',UserRoundCog,'Settings')]:[]),
    ...(owner?[item('/settings#activity','Security activity',Activity,'Settings')]:[]),
    ...(admin?[item('/settings/promotions','Promo codes',BadgePercent,'Settings','promotions')]:[]),
    ...(manage&&packages?[item('/corporate?mode=packages','Buyout packages',Gift,'Bookings')]:[]),
    ...(owner&&communicate?[item('/communications?preferences=1','Notification settings',Bell,'Communications')]:[]),
    ...(secret?[item('/enquiries/secret','Secret Guest List',Mail,'Settings')]:[]),
    security
  ]};
  const finance:Group={label:'Finance',icon:WalletCards,items:[
    ...(can('/payments/reconciliation')?[item('/payments/reconciliation','Reconciliation',Landmark)]:[]),
    ...(accounts?[item('/payments/accounts','Accounts',ReceiptText,'Payments','invoice drafts')]:[]),
    ...(owner?[item('/payments/reviews','Cancellation reviews',WalletCards,'Payments')]:[]),
    ...(path==='/payments'&&params.get('ref')&&manage&&(access.directSave||can('/payments/reconciliation'))?
      [item('/payments?ref='+encodeURIComponent(params.get('ref')!),'Booking payments',Ticket,'Payments')]:[])
  ]};
  const communications:Group={label:'Communications',icon:MessagesSquare,items:[
    ...(communicate?[item('/communications','Message history',Inbox,'Communications'),
      item('/communications/compose','Guest messages',MailPlus,'Communications','compose message'),
      item('/communications/feedback','Booking feedback',MessagesSquare,'Communications'),
      item('/communications/reviews','Guest reviews',Star,'Communications'),
      item('/communications/reviews/notifications','Review notifications',Bell,'Communications')]:[]),
    ...(operational?[item('/communications/operations','Operational notices',Inbox,'Communications')]:[]),
    ...(notices?[item('/communications/staff','Staff emails',Mail,'Communications')]:[]),
    ...(manage&&communicate?[item('/communications/daily','Daily booking review',CalendarDays,'Communications')]:[]),
    ...(can('/issues')?[item('/communications?issues=1','Issue resolutions',LifeBuoy,'Communications')]:[])
  ]};
  const platform:Group={label:'Platform',icon:MonitorCog,items:[
    ...(admin?[item('/operations','Platform Operations',MonitorCog),item('/operations/maintenance','Maintenance controls',Wrench,'Platform Operations')]:[]),
    ...[item('/issues','Staff issues',LifeBuoy),item('/training','Academy',BookOpen),item('/audit','Audit Trail',FileClock),
      item('/verification','Verification',TicketCheck),item('/scam-reports','Scam Reports',ShieldAlert)].filter(d=>can(d.href))
  ]};
  const groups=[...(can('/reports')?[{...reports,items:analytics?reports.items:reports.items.slice(0,1)}]:[]),
    finance,communications,platform].filter(group=>group.items.length);
  const start=owner&&!guest?item('/','Home',House):null;
  const main:Section[]=guest?[
    {label:'Booking',links:[item('/book','Book',TicketPlus,'Guest booking'),...purchases]},
    {label:'Personal',links:[...inbox,...(access.support?[]:safety),guestSecurity]},
    ...(access.support?[supportSection]:[])
  ]:[
    {label:'Box Office',links:[item('/bookings','Bookings',NotebookTabs),item('/customers','Customers',ContactRound),
      item('/enquiries','Enquiries',Inbox),item('/quotes','Quotations',FileText,'Bookings'),
      item('/corporate','Corporate',Building2,'Bookings'),item('/complimentary','Complimentary',Gift)]
      .filter(d=>d.href==='/corporate'?manage:can(d.href))},
    {label:'Shows',links:[item('/calendar','Calendar',CalendarDays),item('/floor','Floor Studio',Armchair),
      item('/arrivals','Arrivals',ScanLine)].filter(d=>can(d.href))},
    {label:'Management',links:[...groups,settings]}
  ];
  const sections=main.filter(section=>section.links.length);
  const switcher=guest?(staff?item(home,'Workspace',PanelTop,'Home'):null):booking;
  const account=guest?[]:[...purchases,...inbox,...safety,security];
  const actions=guest?[]:manage?[item('/bookings/new','New booking',TicketPlus,'Bookings'),
    item('/customers?id=new','New customer',UserRoundPlus,'Customers')]:[];
  const all=sections.flatMap(s=>s.links.flatMap(link=>'items' in link?link.items:[link]));
  const commands=sections.flatMap(s=>s.links.flatMap(link=>'items' in link?
    link.items.map(d=>({...d,group:link.label})):[link]));
  if(start){all.unshift(start);commands.unshift(start)}
  const entries=[...new Map([...actions,...commands,...account,...switcher?[switcher]:[]].map(d=>[d.href,d])).values()];
  let current=path;
  if(guest&&path==='/security')current=guestSecurity.href;
  else if(issues)current='/communications?issues=1';
  else if(personal||path==='/communications/feedback/guest')current=messages.href;
  else if(path==='/communications'&&owner&&params.get('preferences')==='1')current='/communications?preferences=1';
  else if(path==='/book'&&(params.get('mine')==='1'||params.has('ref'))||path.startsWith('/book/'))current=mine.href;
  else if(path==='/settings'&&settings.items.some(d=>d.href===path+hash))current=path+hash;
  else if(path==='/corporate'&&params.get('mode')==='packages'&&packages)current='/corporate?mode=packages';
  else if(path==='/payments')current=finance.items.find(d=>d.href.startsWith('/payments?'))?.href??path;
  else if(path==='/arrivals/manifest')current='/arrivals';
  else if(path==='/bookings/new')current='/bookings';
  const active=all.find(d=>d.href===current);
  const branch=guest?undefined:[...groups,settings].find(group=>group.items.includes(active!));
  const parent=branch?.label??sections.find(s=>active&&s.links.includes(active))?.label;
  const title=actions.find(d=>d.href===path)?.label??(path==='/arrivals/manifest'?'Manifest':active?.label);
  const width=guest?'guest':
    ['/communications/compose','/communications/staff','/communications/reviews/notifications','/enquiries/secret','/operations/maintenance','/security','/verification'].includes(path)?'compact':
    ['/settings','/settings/promotions','/payments/accounts','/payments/reconciliation','/communications/feedback','/communications/reviews','/scam-reports','/training','/issues','/payments','/payments/reviews','/communications/daily','/communications/operations','/arrivals','/complimentary'].includes(path)?'medium':'wide';
  return {width,start,sections,switcher,account,entries,guest,current,home,branch,parent,title,area:active?.area??'Home',
    seatingDemo:guest&&access.seatingDemo,settingsHref:guest?guestSecurity.href:owner?'/settings':'/security'};
}
