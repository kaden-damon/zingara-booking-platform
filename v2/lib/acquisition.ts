// Release 20260930113000 excludes known QA identities from the public cohort.
// A venue, an order source or an address alone never establishes attribution.
export function syntheticCustomer(name:string,email:string){
  const address=email.trim().toLowerCase();
  return /^(test|demo|qa)(\s+(test|demo|qa))?$/i.test(name.trim())||
    /(^|[.+_-])(test|demo|qa)([.+_@-]|$)/.test(address)||address.endsWith('@example.com');
}
