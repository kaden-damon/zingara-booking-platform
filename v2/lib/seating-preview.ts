// Only the isolated launcher passes this opt-in at runtime. Never use the
// request Host as an outbound target. The private bridge rewrites Host.
export function seatingPreview(){
  return process.env.Z2_LOCAL==='1'&&process.env.Z2_SEATING_DEMO==='1';
}
