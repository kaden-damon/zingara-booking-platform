// Public activation has not been authorised. This handler has no record reader.
export function POST() {
  return Response.json({error:'Verification is not available yet. Please contact Box Office.'},
    {status:503,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive'}});
}
export const GET=POST;
