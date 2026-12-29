import {Journey} from '../../../v2/app/book/journey';
import type {GuestInfo} from '../../../v2/lib/guest-types';
import type {PublicStatus} from '../../../v2/lib/maintenance';
import {readFileSync} from 'node:fs';

export default function Preview(){
  const {info,maintenance}:{info:GuestInfo;maintenance:PublicStatus}=JSON.parse(readFileSync('app/projection.json','utf8'));
  return <Journey previewOnly demo={false} scope="tent-preview" initial={null}
    info={info} maintenance={maintenance}
    agreement={null} brands={null}/>;
}
