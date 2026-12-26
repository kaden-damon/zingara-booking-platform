import type { NextConfig } from 'next';
import path from 'node:path';
const config:NextConfig={
  poweredByHeader:false,
  serverExternalPackages:['@napi-rs/canvas'],
  devIndicators:false,
  outputFileTracingRoot:path.resolve('..'),
  outputFileTracingIncludes:{'/api/calendar/table-plan':['../src/templates/Zingara_Table_Plan_Master_Template.xlsx'],
    '/api/book':['Geist-Regular.ttf','EBGaramond-Medium.ttf','cape-town-card.png','joburg-card.png','zingara-stamp.png'].map(asset=>'../public/brand/tickets/'+asset)},
  outputFileTracingExcludes:{'/*':['./.state/**','./.env*','../local-evidence/**','../.env*']},
  images:{unoptimized:true},
  experimental:{cpus:2},
};
export default config;
