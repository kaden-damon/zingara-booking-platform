import type {GuestInfo} from '../../lib/guest-types';

export function PaymentTerms({heading,lines,className}:{heading:string;lines:string[];className:string}){
  return <section className={className}>
    <strong>{heading}</strong>
    {lines.map(text=><p key={text}>{text}</p>)}
  </section>;
}

export function CheckoutPayment({signed,fullOnly,className}:{signed:GuestInfo['notices'];fullOnly:boolean;className:string}){
  const lines=fullOnly?['Full payment is required for this performance.',signed.nye]:[signed.online,signed.upfront,signed.contact];
  return <PaymentTerms heading={signed.heading} lines={lines} className={className}/>;
}

export function Evening({schedule,inclusions}:{schedule:string[][];inclusions:string[]}){
  return <>
    {inclusions.map(text=><p key={text}>{text}</p>)}
    {schedule.map(([key,time])=><p key={key}>{key}{key==='Canapés served'?': ':' · '}{time}</p>)}
  </>;
}

export function CancellationTerms({className,link}:{className:string;link:string}){
  return <details className={className}>
    <summary>Cancellation &amp; guest reductions</summary>
    <p>Standard: 5 days before the show. Late reductions forfeit R550 per cancelled guest. Corporate: 7 days; late cancellations or reductions forfeit cancelled tickets and their prepaid gratuity. Remaining guests’ gratuity stays allocated.</p>
    <p>Forfeited amounts cannot become refunds or bar credit. Eligible refunds follow the authorised process. Buyouts and signed agreements retain their separate terms.</p>
    <a className={link} href="/book?policy=booking-and-cancellation-policy" target="_blank" rel="noreferrer">Read the cancellation policy</a>
  </details>;
}
