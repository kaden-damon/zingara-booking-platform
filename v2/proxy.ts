import {isStaffIssueMediaType,staffIssueMediaMaxFileSize} from '@/lib/staffIssueMedia';
import {quoteByteLimit} from './lib/quote-size';
import {returnTo} from './lib/destination';
import {NextRequest,NextResponse} from 'next/server';

const host='localhost:4270';
export function proxy(request:NextRequest) {
  if(process.env.Z2_LOCAL!=='1'||request.headers.get('host')!==host)
    return new NextResponse(null,{status:404});
  if(!['GET','HEAD'].includes(request.method)){
    const bytes=Number(request.headers.get('content-length'));
    const issues=request.nextUrl.pathname==='/api/admin/issues';
    const upload=request.method==='POST'&&request.nextUrl.searchParams.get('upload')==='true';
    const issueMedia=issues&&upload;
    const evidence=['/api/admin/scam-reports/submit','/api/scam-reports'].includes(request.nextUrl.pathname)&&upload;
    const mime=request.headers.get('content-type')?.split(';')[0].trim();
    const limit=issueMedia?staffIssueMediaMaxFileSize:evidence?4194304:['/api/quotes','/api/payments/accounts'].includes(request.nextUrl.pathname)?quoteByteLimit:131072;
    if((request.method!=='POST'&&!(issues&&request.method==='PATCH')) || request.headers.get('origin')!=='http://'+host ||
       (issueMedia?!isStaffIssueMediaType(mime):evidence?!['image/jpeg','image/png','image/webp'].includes(mime??''):mime!=='application/json') ||
       !Number.isSafeInteger(bytes) || bytes<2 || bytes>limit)
      return new NextResponse(null,{status:403});
  }
  const nonce=Buffer.from(crypto.randomUUID()).toString('base64');
  // Only the static, same-origin seating document is embeddable. Keep the
  // nonce and anti-framing policy for every booking and staff route.
  const tent=request.nextUrl.pathname==='/tent/index.html';
  const policy=[
    "default-src 'self'", tent?"script-src 'self'":"script-src 'self' 'nonce-"+nonce+"' 'strict-dynamic'"+(process.env.NODE_ENV==='development'?" 'unsafe-eval'":""),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "object-src 'none'", "base-uri 'none'",
    "connect-src 'self'", "form-action 'self'", tent?"frame-ancestors 'self'":"frame-ancestors 'none'"
  ].join('; ');
  const headers=new Headers(request.headers);
  headers.set('Content-Security-Policy',policy);
  headers.set('x-z2-route',returnTo(request.nextUrl.pathname+request.nextUrl.search));
  const response=NextResponse.next({request:{headers}});
  response.headers.set('Content-Security-Policy',policy);
  response.headers.set('Cache-Control','private, no-store');
  if(process.env.Z2_QA==='1')response.headers.set('X-Z2-QA','1');
  response.headers.set('X-Robots-Tag','noindex, nofollow, noarchive');
  response.headers.set('Referrer-Policy','no-referrer');
  response.headers.set('X-Content-Type-Options','nosniff');
  response.headers.set('Permissions-Policy',(request.nextUrl.pathname==='/arrivals'?'camera=(self)':'camera=()')+', microphone=(), geolocation=()');
  return response;
}
export const config={matcher:['/((?!_next/static|_next/image|brand/).*)']};
