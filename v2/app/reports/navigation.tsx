import {SectionNav} from '../section-nav';

export const reports=[
  {href:'/reports',label:'Bookings',ariaLabel:'Booking report'},
  {href:'/reports/tickets',label:'Ticket sales',ariaLabel:'Ticket Sales'},
  {href:'/reports/financial',label:'Financials',ariaLabel:'Box Office financials'},
  {href:'/reports/daily',label:'Daily',ariaLabel:'Daily Analytics'},
  {href:'/reports/management',label:'Management',ariaLabel:'Management Analytics'},
  {href:'/reports/forecast',label:'Forecast',ariaLabel:'Management Forecast'},
  {href:'/reports/failures',label:'Failures & recovery',ariaLabel:'Booking Failures & Recovery'},
  {href:'/communications/reviews/report',label:'Reviews'},
];

export function ReportNav(){
  return <SectionNav label="Reports" items={reports}/>;
}
