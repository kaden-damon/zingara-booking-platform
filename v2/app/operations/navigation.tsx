import type {Actor} from '../../lib/common';
import {staffAuthority,auditVenues} from '../../lib/staff';
import {SectionNav} from '../section-nav';

export function OperationsNav({user}:{user:Actor}){
  const owner=user.id==='owner'&&user.role==='owner';
  const staff=staffAuthority(user)?.venues.length;
  const items=[
    ...(owner?[{href:'/operations',label:'Overview',ariaLabel:'Platform Operations'}]:[]),
    ...(user.role==='owner'?[{href:'/settings',label:'Settings'}]:[]),
    ...(owner?[{href:'/operations/maintenance',label:'Maintenance',ariaLabel:'Maintenance Controls'}]:[]),
    ...(staff?[{href:'/issues',label:'Staff issues'},{href:'/training',label:'Academy'}]:[]),
    ...(auditVenues(user).length?[{href:'/audit',label:'Audit trail',ariaLabel:'Audit Trail'}]:[]),
  ];
  return items.length>1?<SectionNav label="Platform operations" items={items}/>:null;
}
