import {seatingPreview} from '../lib/seating-preview';
import '@fontsource-variable/manrope';
import './globals.css';
import {paletteProperties} from '../lib/palette';
import {actor} from '../lib/auth';
import {db} from '../lib/db';
import {canStaff,staffLinks,operationalProfile} from '../lib/staff';
import {accountVenues} from '../lib/accounts';
import {noticeScope} from '../lib/communications-staff';
import {operationalAccess} from '../lib/communications-operational';
import {managesSecret} from '../lib/enquiry-secret';
import {guestSupport} from '../lib/guest-support';
import {Header,SupportHeader} from './header';
import {Suspense} from 'react';
import {staffMaintenance} from '../lib/maintenance';
import StaffMaintenanceBoundary from './operations/maintenance/StaffMaintenanceBoundary';

const blackZ={url:'/brand/MarkBlack.png',type:'image/png',sizes:'228x228'};
export const metadata={
  title:'Zingara · The Royal Countess',robots:{index:false,follow:false},
  icons:{icon:blackZ,apple:blackZ},
};
export default async function Layout({children}:{children:React.ReactNode}){
  const user=await actor();
  const theme=user?db().prepare('SELECT theme FROM preferences WHERE actor=?').get(user.id)?.theme:'dark';
  const status=user?staffMaintenance(user):null;
  return <html lang="en-ZA" style={paletteProperties} data-theme={theme==='light'?'light':'dark'}>
    <body>{user&&<><a href="#content" className="skip">Skip to content</a><Suspense><Header user={user} access={{
      support:guestSupport(),directSave:!!operationalProfile(user),seatingDemo:seatingPreview(),permitted:staffLinks(user),analytics:canStaff(user,'analytics:read'),accounts:!!accountVenues(user).length,
      notices:!!noticeScope(user).length,operational:operationalAccess(user),secret:managesSecret(user),packages:canStaff(user,'settings:manage')
    }}/></Suspense></>}{!user&&guestSupport()&&<Suspense><SupportHeader/></Suspense>}<main id="content" tabIndex={-1}>{status?<Suspense fallback={<p role="status">Loading…</p>}>
      <StaffMaintenanceBoundary key={status.actor} initial={status}>{children}</StaffMaintenanceBoundary>
    </Suspense>:children}</main></body>
  </html>;
}
