'use client';
import {useEffect,useSyncExternalStore} from 'react';

function viewer(){
  const {hostname,protocol,port}=window.location;
  if(port!=='4270')return null;
  // Keep cookies for localhost off the independent HTTP viewer. The private
  // TLS listener marks its own cookies Secure and only accepts its LAN IP.
  if(protocol==='http:'&&hostname==='localhost')return 'http://127.0.0.1:4280/';
  if(protocol==='https:'&&/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hostname)&&
      /^\d+\.\d+\.\d+\.\d+$/.test(hostname))return 'http://'+hostname+':4280/';
  return null;
}

const subscribe=()=>()=>{};
export function Launch({online}:{online:boolean}){
  const target=useSyncExternalStore(subscribe,viewer,()=>undefined);
  useEffect(()=>{
    if(online&&target)window.location.replace(target);
  },[online,target]);
  return !online||target===null?<><p role="status">The 3D preview is unavailable. Your booking is still open in the original tab.</p>
    <button className="secondary" onClick={()=>window.location.reload()}>Try again</button></>:<p role="status">Opening the seating preview…</p>;
}
