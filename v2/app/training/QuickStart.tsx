import c from './academy.module.css';
import Link from 'next/link';
import {getDefaultOpenQuickStartSections,type QuickStartSectionId} from '@/lib/quickStartGuide';
import s from '../desk.module.css';

const guides:Record<QuickStartSectionId,[string,string,string?]>={
  bookings:['Bookings','Search by guest or reference. Review booking, payment, table and ticket status before changing anything.','/bookings'],
  communications:['Communications','Check Communication History before sending a ticket, message, payment link, or review invitation. Local messages stay in the isolated inbox.','/communications'],
  corporate:['Corporate Bookings','Find the company and contact person. Confirm the show, guests and seating section. Check for an existing record before creating anything new.'],
  customers:['Customers & Companies','Search for the existing guest and company first. Review their history before changing contact details.','/customers'],
  floor:['Floor & Arrivals','Choose a performance. Review waiting parties, available tables and existing claims before seating guests. Save and reopen the floor.','/floor'],
  'full-show-buyout':['Create a Buyout','Check the organisation, contact, package, expected attendance and agreed charges. Practise with the Full Venue Buyout exercise.','/training?exercise=buyout'],
  help:['Need Help?','Report the issue with enough detail to reproduce it. Remove guest details and credentials from evidence.','/issues'],
  'payment-controls':['Payment Controls','Check payment evidence and the outstanding amount before making changes. A payment link is valid only for the current balance.'],
  payments:['Payments','Keep transaction fees separate from amounts applied to a booking. Review the recorded receipts and remaining balance.'],
  refunds:['Refunds','Review cancellation terms and payment evidence. A cancellation review does not confirm a settled refund.'],
  analytics:['Reports','Choose the date basis before comparing booking totals with receipts. Use the Box Office report for dated payment evidence.','/reports'],
  'table-plan':['Table Plan','Open the performance calendar, select a date and download the table plan for the correct venue and time.','/calendar'],
  tickets:['Tickets & Door','Check the performance before scanning. Collect the amber Balance Due amount on the night. Leave duplicate or invalid tickets for review.','/arrivals'],
  reviews:['Reviews','Review feedback in Communications. Keep follow-up separate from the original guest response.','/communications/reviews'],
  xero:['Quotes & Xero','Keep the accepted quote version with the invoice draft. Accounts reviews mappings and connects the approved Xero organisation separately.'],
  'zone-full':['When a Zone Is Full','Review the zone and unassigned parties in Floor Studio. Adding an operational table leaves public sales limits unchanged.','/floor'],
};

export function QuickStart({sections}:{sections:QuickStartSectionId[]}){
  const open=getDefaultOpenQuickStartSections(sections);
  return <div className={s.grid+' '+c.guides}>{sections.map(key=>{
    const [title,copy,href]=guides[key];
    return <details key={key} className={s.card} open={open.has(key)}>
      <summary><b>{title}</b></summary><p>{copy}</p>
      {href&&<Link prefetch={false} className={s.link} href={href}>Open {title}</Link>}
    </details>;
  })}</div>;
}
