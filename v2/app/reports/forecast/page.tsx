import r from '../reports.module.css';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {RequestError} from '../../../lib/access';
import {AuthError,requestAccess,signInPath} from '../../../lib/auth';
import {forecast} from '../../../lib/forecast';
import {money,venues} from '../../../lib/common';
import {Filters} from './filters';
import s from '../../desk.module.css';

export default async function Forecast({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const access=await requestAccess();
  if(!access)redirect(await signInPath());
  let data:ReturnType<typeof forecast>;
  try{data=forecast(access,await searchParams)}
  catch(error){
    if(error instanceof AuthError)redirect('/');
    if(!(error instanceof RequestError))throw error;
    return <section className={s.wrap}><h1>Management Forecast</h1><p role="alert">{error.message}</p>
      <Link className={s.link} href="/reports/forecast" prefetch={false}>Reset report</Link>
      <Link className={s.link} href="/reports" prefetch={false}>Reports</Link></section>;
  }
  const {rows,selected,permitted,options}=data;
  return <div className={s.wrap}>
    <div className={s.top}>
      <div><p className="eyebrow">Reports</p><h1>Management Forecast</h1></div>
    </div>
    <p className={s.sub}>Show dates in SAST. Occupancy uses configured capacity. Payment figures reflect saved booking records.</p>
    <Filters key={JSON.stringify(selected)} selected={selected} options={options} permitted={permitted}>
      {!rows.length?<p className={r.empty}>No matching shows.</p>:<>
        <p className={s.sub}>{rows.length} {rows.length===1?'show':'shows'}
          {selected.bookingStatus==='cancelled'?' · Cancelled bookings only':''}
          {selected.seatingZone!=='all'?' · Primary section filter includes all recorded guest allocations for matching bookings.':''}</p>
        <div className={s.list+' '+s.tabular} role="region" aria-label="Forecast results" tabIndex={0}>
          <table aria-label="Management Forecast">
            <thead><tr><th>Date</th><th>Venue</th><th>Guests booked</th>
              <th className="zone-key" data-zone="golden-circle" title="Golden Circle" aria-label="Golden Circle">GC</th><th className="zone-key" data-zone="middle-ring" title="Middle Ring" aria-label="Middle Ring">MR</th>
              <th className="zone-key" data-zone="royal-booths" title="Private Booths" aria-label="Private Booths">PB</th><th className="zone-key" data-zone="royal-balcony" title="Royal Balcony" aria-label="Royal Balcony">RB</th>
              <th>Occupancy</th><th>Amount paid</th><th>Confirmed</th><th>Deposit-paid</th><th>Fully-paid</th>
              <th>Complimentary</th><th>Attention</th></tr></thead>
            <tbody>{rows.map(row=><tr key={row.id}>
              <td>{row.date} · {row.showTime}</td><td>{venues[row.venue]}</td><td>{row.guests}</td>
              <td>{row.zoneGuests.gc}</td><td>{row.zoneGuests.mr}</td><td>{row.zoneGuests.pb}</td><td>{row.zoneGuests.rb}</td>
              <td><span className={r.occupancy}><progress aria-hidden max={100} value={Math.min(100,Math.max(0,row.occupancy))}/>{row.occupancy.toFixed(1)}%</span></td><td>{money(Math.round(row.amountPaid*100))}</td><td>{row.confirmed}</td>
              <td>{row.depositPaid}</td><td>{row.fullyPaid}</td><td>{row.complimentary}</td>
              <td>{row.attention?<b>{row.attention}</b>:'—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </>}
    </Filters>
  </div>;
}
