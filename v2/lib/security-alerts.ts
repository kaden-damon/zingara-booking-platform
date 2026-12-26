// Only fixed categories enter the shared event trail. A throttle scope can
// contain an account identifier or a digest and must never become a target.
export function throttleCategory(scope:string){
  if(scope==='login'||scope.startsWith('login:'))return 'sign-in';
  if(scope.startsWith('factor:'))return 'factor';
  if(scope==='passkeys')return 'passkeys';
  if(scope.startsWith('promo:'))return 'promo';
  return 'other';
}

const headings={
  'auth.rate-limit':'Requests limited',
  'auth.reset':'Account reset',
  'auth.disabled':'Account disabled',
  'auth.recovery-started':'Authenticator recovery started',
  'auth.sessions-ended':'Sessions ended',
  'auth.other-sessions-revoked':'Other sessions ended',
  'auth.passkey-added':'Passkey added',
  'auth.passkey-removed':'Passkey removed',
  'staff.assigned':'Staff assignment changed',
  'staff.revoked':'Staff assignment revoked',
  'verification.preview-granted':'Preview access granted',
  'verification.preview-revoked':'Preview access revoked',
} as const;

// Static allowlist shared by the owner feed, audit filters and acknowledgement.
export const securityAlertSql='('+Object.keys(headings).map(action=>"'"+action+"'").join(',')+')';

export function securityAlertLabel(action:string,target:unknown){
  if(action==='auth.rate-limit'){
    if(target==='sign-in')return 'Sign-in attempts limited';
    if(target==='factor')return 'Authenticator attempts limited';
    if(target==='passkeys')return 'Passkey attempts limited';
    if(target==='promo')return 'Promo code attempts limited';
  }
  return Object.hasOwn(headings,action)?headings[action as keyof typeof headings]:'Security activity';
}
