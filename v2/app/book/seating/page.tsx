import {notFound} from 'next/navigation';
import {requireActor} from '../../../lib/auth';
import {seatingPreview} from '../../../lib/seating-preview';
import {Launch} from './launch';
import s from '../book.module.css';

export default async function SeatingDemo(){
  if(!seatingPreview())notFound();
  await requireActor();
  // Probe the fixed local viewer only, with no booking details or credentials.
  // Do not send the owner to a different service if the port has been reused.
  let online=false;
  try{
    const response=await fetch('http://127.0.0.1:4280/',{
      redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(1800)
    });
    online=response.ok&&response.headers.get('content-type')?.includes('text/html')===true&&
      (await response.text()).includes('<title>Enter the Tent · Zingara</title>');
  }catch{/* An independent preview may be stopped. */}
  return <section className={s.document}>
    <h1>3D seating</h1>
    <Launch online={online}/>
  </section>;
}
