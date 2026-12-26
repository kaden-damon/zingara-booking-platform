// Genuine/public intake has no approval and no write path in this environment.
export function POST(){
  return Response.json({error:'Reporting is not available yet. Please contact Box Office.'},
    {status:503,headers:{'Cache-Control':'private, no-store'}});
}
