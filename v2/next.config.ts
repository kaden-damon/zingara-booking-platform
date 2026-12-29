import type { NextConfig } from 'next';
import path from 'node:path';
const config:NextConfig={
  poweredByHeader:false,
  // Standalone documents (including waitlist printouts) use the browser fallback.
  async rewrites(){return [{source:'/favicon.ico',destination:'/brand/MarkBlack.png'}]},
  serverExternalPackages:['@napi-rs/canvas'],
  devIndicators:false,
  outputFileTracingRoot:path.resolve('..'),
  outputFileTracingIncludes:{'/api/reports/daily':['./src/templates/Zingara_Daily_Analytics_Master_Template.xlsx'],
    '/api/calendar/table-plan':['../src/templates/Zingara_Table_Plan_Master_Template.xlsx'],
    '/api/book':['Geist-Regular.ttf','EBGaramond-Medium.ttf','cape-town-card.png','joburg-card.png','zingara-stamp.png'].map(asset=>'../public/brand/tickets/'+asset)},
  outputFileTracingExcludes:{'/*':['./.state/**','./.env*','../local-evidence/**','../.env*']},
  images:{unoptimized:true},
  // One issue attachment per request. The proxy retains the lower limits for every other route.
  experimental:{cpus:2,proxyClientMaxBodySize:25*1024*1024},
};
export default config;
