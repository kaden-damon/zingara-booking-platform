import '@fontsource-variable/manrope';
import './globals.css';
import {actor} from '../lib/auth';
import {db} from '../lib/db';
import {staffLinks} from '../lib/staff';
import {Header} from './header';

export const metadata={title:'Zingara · The Royal Countess',robots:{index:false,follow:false},icons:{icon:'/brand/wax-seal.png',apple:'/brand/staff-192.png'}};
export default async function Layout({children}:{children:React.ReactNode}){
  const user=await actor();
  const theme=user?db().prepare('SELECT theme FROM preferences WHERE actor=?').get(user.id)?.theme:'dark';
  return <html lang="en-ZA" data-theme={theme==='light'?'light':'dark'}>
    <body>{user&&<Header user={user} permitted={staffLinks(user)}/>}<main>{children}</main></body>
  </html>;
}
