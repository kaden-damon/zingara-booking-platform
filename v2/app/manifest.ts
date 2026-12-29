import type {MetadataRoute} from 'next';
import {getStaffPwaManifest} from '@/lib/pwaManifests';

// The isolated staff routes sit at the origin root. Never start with a ticket,
// login token or saved performance in the URL.
export default function manifest():MetadataRoute.Manifest{
  return {...getStaffPwaManifest(),id:'/arrivals',scope:'/',start_url:'/arrivals',
    // Refresh installed icons independently of the unchanged app ID and launch route.
    icons:[192,512].map(size=>({src:'/brand/staff-'+size+'.png?v=black-z',sizes:size+'x'+size,type:'image/png'}))};
}
