import {customerExportColumns,defaultCustomerExportColumns,type CustomerExportColumn} from '@/lib/customerExport';

export const personFields={
  name:'Customer name',email:'Email',mobile:'Mobile',jobTitle:'Job title',vip:'VIP tags',dietary:'Dietary requirements',notes:'Relationship notes',
};
export const companyFields={
  legalName:'Legal company name',tradingName:'Trading name',registrationNumber:'Registration number',vatNumber:'VAT number',
  billingEmail:'Billing email',phone:'Phone',billingAddressLine1:'Billing address',billingAddressLine2:'Address line 2',
  billingSuburb:'Suburb',billingCity:'City',billingProvince:'Province',billingPostalCode:'Postal code',billingCountry:'Country',
};
export type PersonValues=Record<keyof typeof personFields,string>;
export type CompanyValues=Record<keyof typeof companyFields,string>;
export type DirectoryTab='customers'|'companies';
export const kinds={all:'All types',standard:'Standard',corporate:'Corporate',buyout:'Buyout',comp:'Complimentary'};
export const archiveOptions={active:'Active',archived:'Archived',all:'All records'};
export const defaultColumns:CustomerExportColumn[]=defaultCustomerExportColumns.filter(key=>key!=='refunds');
export const availableColumns=(crm:boolean)=>(Object.keys(customerExportColumns) as CustomerExportColumn[])
  .filter(key=>!['refunds','netPayments'].includes(key)&&(crm||!['notes','dietary'].includes(key)));
// The release validator accepts UUIDs. Give integer projection keys a stable, scoped encoding.
export function projectionKey(id:number){return '00000000-0000-4000-8000-'+id.toString(16).padStart(12,'0')}
