import {requestAccess,AuthError} from '../../lib/auth';
import {RequestError} from '../../lib/access';
import {staffTickets} from '../../lib/staff-sale';

export async function StaffTickets({reference}:{reference:string}){
  const access=await requestAccess();
  if(!access)return null;
  let tickets;
  try{tickets=staffTickets(access,reference).tickets;}
  catch(error){
    if(!(error instanceof AuthError||error instanceof RequestError))throw error;
  }
  if(!tickets)return <p>Tickets unavailable. Check this booking.</p>;
  return <div>{tickets.map((ticket,index)=>ticket.valid&&
      <a key={ticket.id} className="secondary" target="_blank" rel="noopener noreferrer"
        href={'/api/bookings/staff-sale?ref='+encodeURIComponent(reference)+'&ticket='+ticket.id}>Ticket {index+1} QR</a>)}</div>;
}
