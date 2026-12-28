// Describe the recorded action without deriving a new outcome or actor.
const labels:Record<string,string>={
  'auth.signed-in':'Signed in','auth.signed-out':'Signed out','auth.sign-in':'Sign-in attempt',
  'auth.enrolled':'Authenticator paired','auth.provision':'Account provisioned',
  'auth.rate-limit':'Sign-in limit reached','security.acknowledged':'Security alert acknowledged',
  'booking.cancel':'Booking cancellation','booking-lock.release':'Booking lock released',
  'booking-lock.acquire':'Booking lock acquired','customer.create':'Customer creation',
  'customer.edit':'Customer edit','customer.link':'Customer link',
  'notification.changed':'Notification settings changed','notification.batch':'Notification batch',
  'quote.issue':'Quotation issued','quote.draft':'Quotation draft','quote.accept':'Quotation acceptance',
  'experience.config':'Secret Password preferences','notification.activity-preference':'Staff notification preferences',
  'venue.sales':'Booking window settings','analytics.management_forecast_exported':'Management forecast export',
  'settings.cookie-privacy':'Cookie and privacy settings','venue.family-rate':'Friends & Family rate',
  'scam.list':'Scam Reports list','balance.create':'Balance link created','balance.send':'Balance link dispatch',
  'balance.revoke':'Balance link revocation','balance.pay':'Balance payment'
};
export function activityName(action:string){
  if(Object.hasOwn(labels,action))return labels[action];
  return action.replace(/[._-]+/g,' ').replace(/\bperformance(s?)\b/gi,'show$1')
    .replace(/\b(qr|eft|vat|mfa|pdf|csv|vip|id)\b/gi,s=>s.toUpperCase()).replace(/^./,s=>s.toUpperCase());
}
