import {requireActor} from '../../lib/auth';
import {cookiePrivacy} from '../../lib/privacy';
import {Choices} from './privacy';

export default async function BookLayout({children}:{children:React.ReactNode}){
  await requireActor();
  const {config,revision}=cookiePrivacy();
  return <>{children}{config.enabled&&<Choices key={revision} config={config}/>}</>;
}
