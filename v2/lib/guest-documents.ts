import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import JSZip from 'jszip';
import { getCustomerExperienceTimes } from '@/lib/experienceTimes';
import { resolveTicketTableColour } from '@/lib/ticketPresentation';
import { getAllTicketsZipFilename, getIndividualTicketPdfFilename } from '@/lib/ticketBulkDownload';
import { createDownloadableTicketPdfBytes, formatTicketDisplayDate, type DownloadableTicketPdfInput,
  type TicketPdfRenderCanvas, type TicketPdfRenderImage, type TicketPdfRenderRuntime } from '@/lib/ticketPdf';
import {performancePhrase} from './experience-phrase';
import { admissionCode, verifyTicketBooking } from './admission';
import { settings } from './availability';
import { type Zone, zones } from './common';
import { GuestError, ownOrder } from './guest';
import { ticketDocumentRequest } from './guest-types';

const artwork=join(process.cwd(),'..','public','brand','tickets');
const files=new Set(['cape-town-card.png','joburg-card.png','zingara-stamp.png']);
const fonts=[['Zingara Ticket Sans','Geist-Regular.ttf'],['Zingara Ticket Serif','EBGaramond-Medium.ttf']];
const rendering=new Set<string>();

// Reuse the release layout. Decode the original artwork only once per request.
// Missing images (especially QR) must prevent release of an incomplete ticket.
function runtime():TicketPdfRenderRuntime {
  for (const [family,file] of fonts) {
    if (!GlobalFonts.has(family) && !GlobalFonts.register(readFileSync(join(artwork,file)),family))
      throw new GuestError('Ticket fonts unavailable.',503);
  }
  const images=new Map<string,TicketPdfRenderImage>();
  return {
    createCanvas:(w,h)=>createCanvas(w,h) as unknown as TicketPdfRenderCanvas,
    fontFamilies:{sans:'"Zingara Ticket Sans"',serif:'"Zingara Ticket Serif"'},
    async loadImage(source) {
      if (source.startsWith('data:image/png;base64,')) return await loadImage(source) as unknown as TicketPdfRenderImage;
      const file=source.slice('/brand/tickets/'.length);
      if (!source.startsWith('/brand/tickets/') || !files.has(file)) throw new GuestError('Ticket artwork unavailable.',503);
      const cached=images.get(file);
      if (cached) return cached;
      const image=await loadImage(join(artwork,file)) as unknown as TicketPdfRenderImage;
      images.set(file,image);
      return image;
    },
  };
}

const changed='Tickets are unavailable or changed. Reopen the booking.';
function selection(actor:string,request:Record<string,unknown>) {
  const {ref,show,id,versions}=request;
  if (typeof ref!=='string' || !/^ZNG-[A-Z0-9]{6}$/.test(ref) || typeof show!=='number' ||
      !(id===null || typeof id==='number' && Number.isSafeInteger(id))) throw new GuestError('Choose a ticket.');
  const order=ownOrder(actor,ref);
  if (order.kind!=='booking' || order.status!=='confirmed' || order.showId!==show || order.tickets.length!==order.guests ||
      id===null && order.guests<2 || !Array.isArray(versions) ||
      JSON.stringify(versions)!==JSON.stringify(ticketDocumentRequest(order,id).versions)) throw new GuestError(changed,409);
  verifyTicketBooking(ref,show);
  const schedule=getCustomerExperienceTimes(settings(),order.venue);
  const zoneId=(Object.keys(zones) as Zone[]).find(zone=>zones[zone]===order.section);
  if (!schedule || !zoneId) throw new GuestError(changed,409);
  const colour=resolveTicketTableColour({zoneId,zoneTitle:order.section});
  const secretPassword=performancePhrase(show);
  const entries=order.tickets.flatMap((ticket,i)=>{
    if (id!==null && id!==ticket.id) return [];
    const code=ticket.status==='valid' ? admissionCode(ticket.id,show) : null;
    // The inherited print renderer uppercases its QR payload. Never alter a
    // case-sensitive legacy pass, disclose it in a filename or create a new one.
    if (!code || code.toUpperCase()!==code) throw new GuestError(changed,409);
    const input:DownloadableTicketPdfInput={
      ...schedule,secretPassword,location:order.venue,showDate:formatTicketDisplayDate(order.date),tableSeat:'Table TBC',
      guestName:ticket.name.trim() || 'Guest '+(i+1),ticketIndex:i+1,ticketTotal:order.guests,ticketCode:code,
      zoneTitle:order.section,zoneBorder:colour.border,zoneBackground:colour.background,
    };
    return [{input,name:getIndividualTicketPdfFilename(ref+'-'+String(i+1).padStart(2,'0'))}];
  });
  if (!entries.length) throw new GuestError(changed,404);
  return {entries,name:id===null?getAllTicketsZipFilename(ref):entries[0].name,bulk:id===null};
}

export async function ticketDocument(actor:string,request:Record<string,unknown>,check:()=>void,signal?:AbortSignal) {
  check();
  if (rendering.has(actor)) throw new GuestError('A ticket download is in progress.',429);
  rendering.add(actor);
  try {
    const initial=selection(actor,request);
    const renderer=runtime();
    const zip=initial.bulk?new JSZip():null;
    let bytes:Uint8Array|undefined;
    for (const entry of initial.entries) {
      signal?.throwIfAborted();
      bytes=await createDownloadableTicketPdfBytes(entry.input,renderer);
      if (zip) zip.file(entry.name,bytes,{binary:true,compression:'STORE'});
    }
    if (zip) bytes=await zip.generateAsync({type:'uint8array',compression:'STORE'});
    // Rendering yields to other requests. Re-authorise and re-read the same
    // owner, performance, receipt, ticket population, schedule and QR before release.
    signal?.throwIfAborted();
    check();
    if (!bytes || JSON.stringify(selection(actor,request))!==JSON.stringify(initial)) throw new GuestError(changed,409);
    return new Response(new Uint8Array(bytes),{headers:{
      'Content-Type':zip?'application/zip':'application/pdf',
      'Content-Disposition':'attachment; filename="'+initial.name+'"',
      'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store',
    }});
  } finally { rendering.delete(actor); }
}
