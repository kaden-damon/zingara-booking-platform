import {SectionNav} from '../section-nav';
import type {Actor} from '../../lib/common';
import {operationalAccess} from '../../lib/communications-operational';
import {noticeScope} from '../../lib/communications-staff';
import {canStaff,staffAuthority} from '../../lib/staff';

export function CommunicationsNav({user,issues=false,review=false}:{user:Actor;issues?:boolean;review?:boolean}){
  const manage=canStaff(user,'communications:manage');
  const items=[
    ...(manage?[
      {href:'/communications',label:'Message history',active:issues?false:undefined},
      {href:'/communications/compose',label:'Guest messages'},
      {href:'/communications/reviews',label:'Guest reviews',active:review?true:undefined},
    ]:[{href:'/communications?mine=1',label:'My messages'}]),
    ...(operationalAccess(user)?[{href:'/communications/operations',label:'Operational notices'}]:[]),
    ...(noticeScope(user).length?[{href:'/communications/staff',label:'Staff emails'}]:[]),
    ...(manage&&canStaff(user,'bookings:manage')?[{href:'/communications/daily',label:'Daily review',ariaLabel:'Daily Booking Review'}]:[]),
    ...(staffAuthority(user)?.venues.length?[{href:'/communications?issues=1',label:'Issue resolutions',active:issues}]:[]),
  ];
  return <SectionNav label="Communications workspace" items={items}/>;
}
