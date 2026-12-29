import {issueAdmissionTicket,requireTicketStorage} from './admission';
import {db} from './db';
import {expectInput} from './access';
import {changed,verifyCorporateBooking} from './corporate-proof';

// A Buyout has an explicit, non-decreasing entitlement. Payment alone never
// changes that entitlement. No guest account is manufactured for a staff order.
export function issueCorporateTickets(id:number){
  const store=db();
  expectInput(store.isTransaction,changed,409);
  const proof=verifyCorporateBooking(id);
  const booking=store.prepare(`SELECT show_id,ref FROM bookings WHERE id=? AND status='confirmed'
    AND payment='fully_paid' AND paid>=total AND balance=0`).get(id);
  expectInput(booking,changed,409);
  if(!proof.ticketCount)return [];
  requireTicketStorage();
  const issued=store.prepare(`SELECT t.id,t.status,a.show_id,n.name FROM tickets t
    LEFT JOIN admission_tickets a ON a.ticket=t.id LEFT JOIN guest_ticket_names n ON n.id=t.id
    WHERE t.booking_id=? ORDER BY t.id`).all(id).filter(t=>!proof.attendanceRetired.includes(Number(t.id)));
  expectInput(issued.length<=proof.ticketCount&&issued.every(t=>t.status==='valid'&&t.show_id===booking.show_id&&t.name!==null),changed,409);
  const tickets=issued.map(t=>Number(t.id));
  const insert=store.prepare("INSERT INTO tickets(booking_id,status) VALUES(?,'valid')");
  const label=store.prepare('INSERT INTO guest_ticket_names(id,name) VALUES(?,?)');
  while(tickets.length<proof.ticketCount){
    const ticket=Number(insert.run(id).lastInsertRowid);
    label.run(ticket,tickets.length?'':proof.customer);
    issueAdmissionTicket(ticket,Number(booking.show_id));
    tickets.push(ticket);
  }
  return tickets;
}
