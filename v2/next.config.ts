import type { NextConfig } from 'next';
import path from 'node:path';
const config:NextConfig={
  poweredByHeader:false,
  devIndicators:false,
  outputFileTracingRoot:path.resolve('..'),
  outputFileTracingExcludes:{'/*':['./.state/**','./.env*','../local-evidence/**','../.env*']},
  images:{unoptimized:true},
  experimental:{cpus:2},
};
export default config;
