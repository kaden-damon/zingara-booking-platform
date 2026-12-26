import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import QRCode from 'qrcode';
import {sample} from './imported-codes.mjs';
import {browserOptions} from './qa-browser.mjs';

const origin='http://localhost:4270';
const fake='--use-fake-device-for-media-stream';
let fixture;

// The only frame content is a hardcoded fictional imported ticket.
// Start blank to exercise the video and decoder before the QR appears.
function clip(){
  const width=640,height=480,pixels=width*height;
  const empty=Buffer.alloc(pixels*3/2,128);
  empty.fill(235,0,pixels);
  const ticket=Buffer.from(empty);
  const {modules}=QRCode.create(sample.codes[0],{errorCorrectionLevel:'H'});
  const unit=Math.floor(440/(modules.size+8));
  const left=Math.floor((width-modules.size*unit)/2);
  const top=Math.floor((height-modules.size*unit)/2);
  for(let row=0;row<modules.size;row++)for(let col=0;col<modules.size;col++){
    if(!modules.get(row,col))continue;
    for(let y=0;y<unit;y++){
      const start=(top+row*unit+y)*width+left+col*unit;
      ticket.fill(16,start,start+unit);
    }
  }
  const frames=[Buffer.from('YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n')];
  for(let n=0;n<16;n++)frames.push(Buffer.from('FRAME\n'),n<6?empty:ticket);
  return Buffer.concat(frames);
}

export async function cameraLaunch(){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(!fixture,'Only one active QA camera fixture is allowed.');
  const folder=await mkdtemp(join(tmpdir(),'zingara-camera-'));
  const file=join(folder,'fictional.y4m');
  const dispose=async()=>{
    if(fixture!==file)return;
    fixture=undefined;
    await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e});
    await rmdir(folder);
  };
  fixture=file;
  try{await writeFile(file,clip(),{mode:0o600,flag:'wx'})}
  catch(e){await dispose();throw e}
  return {options:{...browserOptions,args:[...browserOptions.args,fake,'--use-file-for-fake-video-capture='+file]},dispose};
}

async function checkSource(page){
  assert.equal(process.env.Z2_QA,'1');
  assert.ok(fixture);
  assert.equal(new URL(page.url()).origin,origin);
  assert.equal(new URL(page.url()).pathname,'/arrivals');
  // Fail closed before requesting camera permission if this is not the
  // dedicated headless browser launched with both fictional-input flags.
  const session=await page.context().browser().newBrowserCDPSession();
  try{
    const command=await session.send('Browser.getBrowserCommandLine');
    assert.ok(command.arguments.includes(fake)&&
      command.arguments.includes('--use-file-for-fake-video-capture='+fixture)&&
      command.arguments.some(arg=>arg.startsWith('--headless')));
  }finally{await session.detach()}
  const manifest=await page.evaluate(async()=>{
    const href=document.querySelector('link[rel="manifest"]')?.href;
    if(!href||new URL(href).origin!==location.origin||new URL(href).pathname!=='/manifest.webmanifest')return null;
    const response=await fetch(href,{cache:'no-store',redirect:'error'});
    if(!response.ok)return null;
    const data=await response.json();
    return {start:data.start_url,scope:data.scope,display:data.display};
  });
  assert.deepEqual(manifest,{start:'/arrivals',scope:'/',display:'standalone'});
  const runtime=await page.evaluate(async()=>{
    const sw=await Promise.race([navigator.serviceWorker.ready,new Promise(resolve=>setTimeout(()=>resolve(null),4000))]);
    if(!sw)return null;
    const manifest=await (await fetch('/manifest.webmanifest')).json();
    const sizes=await Promise.all(manifest.icons.map(async icon=>{
      const image=new Image();
      image.src=icon.src;
      await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    }));
    return {scope:new URL(sw.scope).pathname,active:sw.active?.state,sizes,caches:(await caches.keys()).length};
  });
  assert.deepEqual(runtime,{scope:'/arrivals',active:'activated',sizes:[[192,192],[512,512]],caches:0});
  const permitted=await page.evaluate(()=>{
    const policy=document.permissionsPolicy||document.featurePolicy;
    return isSecureContext&&policy?.allowsFeature('camera')&&!policy.allowsFeature('microphone')&&
      Function.prototype.toString.call(navigator.mediaDevices.getUserMedia).includes('[native code]');
  });
  assert.ok(permitted,'Expected native video access on the isolated Arrivals document only.');
}

export async function pwaCameraCheck(page,show){
  await checkSource(page);
  const context=page.context();
  const camera=page.getByRole('button',{name:'Scan QR',exact:true});
  const permission=()=>page.evaluate(async()=> (await navigator.permissions.query({name:'camera'})).state);
  const denied=async()=>{
    await context.grantPermissions([],{origin});
    assert.equal(await permission(),'denied');
    await camera.click();
    await page.getByRole('alert').filter({hasText:'Camera permission denied'}).waitFor();
    assert.equal(await page.locator('video').count(),0);
    assert.ok(await page.getByLabel('Ticket code or booking reference').isEnabled());
  };
  const grant=async()=>{
    await context.grantPermissions(['camera'],{origin});
    assert.equal(await permission(),'granted');
  };
  const policy=await page.evaluate(async show=>{
    const paths=[location.pathname+location.search,'/arrivals/manifest?show='+show,'/book'];
    return Promise.all(paths.map(async path=>{
      const result=await fetch(path,{method:'HEAD',cache:'no-store',redirect:'error'});
      return result.ok&&result.headers.get('x-z2-qa')==='1'?result.headers.get('permissions-policy'):null;
    }));
  },show);
  assert.match(policy[0],/camera=\(self\)/);
  for(const value of policy.slice(1))assert.match(value,/camera=\(\)/);
  let blocked=0,inspections=0;
  const guard=async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin){
      if(req.method()==='GET'&&url.pathname.startsWith('/_next/'))return route.fallback();
      if(url.pathname==='/api/arrivals'&&req.method()==='POST'){
        const body=req.postDataJSON();
        if(body.action==='inspect'&&body.show===show&&body.entry===sample.codes[0]&&!inspections){
          inspections++;
          return route.fallback();
        }
      }
    }
    blocked++;
    return route.abort();
  };
  await page.route('**/*',guard);
  try{
    await denied();
    await grant();
    await context.clearPermissions();
    assert.notEqual(await permission(),'granted');
    await denied();
    assert.equal(inspections,0);
    await grant();
    // Observe real media playback without overriding getUserMedia or the decoder.
    await page.evaluate(()=>{
      document.addEventListener('playing',e=>{
        const stream=e.target.srcObject;
        if(stream instanceof MediaStream)window.qaVideoTrack=stream.getVideoTracks()[0];
      },{capture:true,once:true});
    });
    const inspected=page.waitForResponse(r=>r.url()===origin+'/api/arrivals'&&r.request().method()==='POST');
    await camera.click();
    assert.equal((await inspected).status(),200);
    await page.getByRole('button',{name:'Check in ticket 1',exact:true}).waitFor();
    assert.equal(await page.locator('video').count(),0);
    assert.ok(await page.evaluate(()=>{
      const ended=window.qaVideoTrack?.readyState==='ended';
      delete window.qaVideoTrack;
      return ended;
    }),'Camera must release the track after decoding the ticket.');
    assert.equal(inspections,1);
    assert.equal(blocked,0,'Camera workflow attempted an unexpected request.');
    console.log('PWA camera passed. Standalone manifest, gated video, revoked and denied permission, one native Chrome inspection from a fictional video.');
  }finally{
    await context.clearPermissions();
    await page.unroute('**/*',guard);
  }
}
