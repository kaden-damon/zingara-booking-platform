'use client';

import {CircleAlert} from 'lucide-react';

export default function ErrorPage({reset}:{reset:()=>void}){
  return <section className="page-state" role="alert"><CircleAlert size={28} aria-hidden/>
    <h1>We couldn’t open this page.</h1>
    <p>Check saved changes before submitting again.</p>
    <button className="secondary" onClick={reset}>Try again</button></section>
}
