import Image from 'next/image';
import '../../../v2/node_modules/@fontsource-variable/manrope/index.css';
import '../../../v2/app/globals.css';
import {paletteProperties} from '../../../v2/lib/palette';

export const metadata={
  title:'Enter the Tent · Zingara',
  robots:{index:false,follow:false},
  icons:{icon:'/brand/MarkBlack.png',apple:'/brand/MarkBlack.png'},
};

export default function Layout({children}:{children:React.ReactNode}){
  return <html lang="en-ZA" data-theme="dark" style={paletteProperties}>
    <body style={{paddingInlineStart:0}}>
      <header data-guest="true" style={{display:'flex',alignItems:'center',justifyContent:'center',gap:12,
        minHeight:'var(--header)',padding:'8px 16px',borderBottom:'1px solid var(--line)',fontSize:13}}>
        <Image unoptimized width="28" height="28" src="/brand/HeaderZ.png" alt="Zingara"/>
        <p><strong style={{color:'var(--yellow)'}}>Preview</strong> · Fictional shows and prices. Booking is disabled.</p>
      </header>
      <main id="content" tabIndex={-1}>{children}</main>
    </body>
  </html>;
}
