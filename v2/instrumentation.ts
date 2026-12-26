export async function register(){
  if(process.env.NEXT_RUNTIME==='nodejs'&&process.env.Z2_SCHEDULER==='1'&&process.env.Z2_LOCAL==='1'){
    const {dispatchScheduled}=await import('./lib/communications');
    const {expireHolds}=await import('./lib/checkout');
    const run=()=>{
      try{expireHolds()}catch{console.error('Local checkout expiry could not complete.')}
      try{dispatchScheduled()}catch{console.error('Local notification worker could not commit a batch.')}};
    run();
    setInterval(run,30_000).unref();
  }
}
