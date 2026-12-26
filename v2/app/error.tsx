'use client';
export default function ErrorPage({reset}:{reset:()=>void}){
  return <section style={{padding:'5vw'}} role="alert"><h1>We couldn’t open this page.</h1>
    <p style={{marginBlock:14}}>Check saved changes before submitting again.</p>
    <button className="secondary" onClick={reset}>Try again</button></section>
}
