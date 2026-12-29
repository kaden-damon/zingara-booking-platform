import Link from 'next/link';
import {requireActor} from '../../../../lib/auth';
import {feedbackInvitation,installBookingFeedback} from '../../../../lib/communications-feedback';
import {Questionnaire} from '../actions';
import c from '../../mail.module.css';
import s from '../../../desk.module.css';

export default async function BookingExperience({searchParams}:{searchParams:Promise<{invitation?:string}>}){
  const user=await requireActor();
  const {invitation}=await searchParams;
  installBookingFeedback();
  const id=typeof invitation==='string'?invitation:'';
  const link=feedbackInvitation(user,id);
  return <div className={s.wrap+' '+c.reviewForm}>
    <div className={s.top}><h1>Booking experience</h1>
      <Link className="secondary" href="/communications?mine=1">My messages</Link></div>
    <article className={s.card}>
      {!link?<p>This invitation is unavailable.</p>:link.submitted?<p role="status">Thank you for sharing your thoughts.</p>:<>
        {link.preview?<p>Approval preview · No customer feedback will be saved.</p>:<p>Your answers stay private with the Zingara team.</p>}
        <Questionnaire key={id} id={id} preview={link.preview}/>
      </>}
    </article>
  </div>
}
