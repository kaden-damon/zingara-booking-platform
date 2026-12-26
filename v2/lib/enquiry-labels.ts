export const corporateStatuses={
  'corporate-tentative':'Corporate Tentative','quote-sent':'Quote Sent','awaiting-acceptance':'Awaiting Acceptance',
  'awaiting-payment':'Awaiting Payment',confirmed:'Confirmed',cancelled:'Cancelled',
};
export const enquiryLabels:Record<string,string>={...corporateStatuses,
  waiting:'Waiting',promoted:'Promoted',converted:'Converted',removed:'Removed',
};
export const actionLabels:Record<string,string>={claim:'Assigned',release:'Released',status:'Status changed',note:'Note',contact:'Contact recorded',
  follow:'Scheduled',complete:'Follow-up completed',remove:'Removed',archive:'Archived',restore:'Restored',convert:'Booking linked',promote:'Promoted'};
