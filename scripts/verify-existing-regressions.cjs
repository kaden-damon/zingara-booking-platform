/* eslint-disable @typescript-eslint/no-require-imports -- Independent processes prevent fixture globals from leaking between suites. */
const fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const files=fs.readdirSync("src",{recursive:true}).filter(file=>/\.test\.(?:ts|tsx|cjs|mjs)$/.test(file)).map(file=>path.join("src",file)).sort();
const result=spawnSync(process.execPath,["--experimental-test-module-mocks","--experimental-loader","./scripts/zingara-test-loader.mjs","--require","./scripts/register-zingara-tests.cjs","--test","--test-concurrency=2",...files],{stdio:"inherit",env:{...process.env}});
if(result.error)throw result.error;
process.exitCode=result.status??1;
