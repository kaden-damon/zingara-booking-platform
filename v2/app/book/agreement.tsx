// Released checkout confirmation. Keep the catalogue itself server-only.
export function BookingAgreement(){
  return <span>I have read and agree to the <a href="/book?policy=terms-and-conditions" target="_blank" rel="noreferrer">Terms &amp; Conditions</a>, <a href="/book?policy=booking-terms" target="_blank" rel="noreferrer">Booking Terms</a> and <a href="/book?policy=booking-and-cancellation-policy" target="_blank" rel="noreferrer">Booking &amp; Cancellation Policy</a>.</span>;
}

export function StaffAgreement({age}:{age:string}){
  return <label><span><input name="consent" type="checkbox" required/> {age} <BookingAgreement/> <a href="/book?policy=privacy-policy" target="_blank" rel="noreferrer">Privacy Policy</a></span></label>;
}
