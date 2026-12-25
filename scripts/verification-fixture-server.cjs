/* eslint-disable @typescript-eslint/no-require-imports -- Local-only HTTP fixture transport; never deployed or imported by application code. */
const http=require("node:http"),fs=require("node:fs"),crypto=require("node:crypto");
const {PGlite}=require(process.env.PGLITE_MODULE||"@electric-sql/pglite");
const port=Number(process.env.VERIFICATION_FIXTURE_PORT||4591);
const serviceKey="fictional-local-fixture-service-key",anonKey="fictional-local-fixture-anon-key";
const ids={owner:"e8598359-54a0-4e1f-a635-1ec8ae02cb78",fatima:"3ac09b59-fc3f-4c6d-9bb3-8dd47a077188",other:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};
const users={owner:"11111111-1111-4111-8111-111111111111",fatima:"22222222-2222-4222-8222-222222222222",other:"33333333-3333-4333-8333-333333333333"};
const tokens=Object.fromEntries(Object.entries(users).map(([key,sub])=>[key,[Buffer.from(JSON.stringify({alg:"HS256",typ:"JWT"})).toString("base64url"),Buffer.from(JSON.stringify({sub,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+86400,role:"authenticated"})).toString("base64url"),"fictional-local-test-signature"].join(".")]));
const db=new PGlite(),objects=new Map();let requests=0,failNextRpc="",failNextFeedback=false;
async function body(req,max=5*1024*1024){const chunks=[];let n=0;for await(const b of req){n+=b.length;if(n>max)throw Error("FIXTURE_BODY_LIMIT");chunks.push(b);}return Buffer.concat(chunks);}
const query=async(sql,args=[])=>(await db.query(sql,args)).rows;
function identifier(s){if(!/^[a-z_][a-z0-9_]*$/.test(s))throw Error("FIXTURE_IDENTIFIER");return '"'+s+'"';}
async function start(){
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table bookings(id uuid primary key);
    create table staff_profiles(id uuid primary key,user_id uuid,active boolean,full_name text,email text,role_id uuid,venue_scope text[],roles jsonb,platform_owner_bindings jsonb);
    create table platform_owner_bindings(staff_profile_id uuid,auth_user_id uuid,authority text);
    create table admin_policy_acceptances(id uuid primary key default gen_random_uuid(),staff_profile_id uuid,policy_key text,policy_version text);
    create table platform_preferences(preference_key text primary key,config jsonb,revision integer);
    create table management_email_notification_routes(notification_key text primary key,enabled boolean,to_staff_profile_ids uuid[],cc_staff_profile_ids uuid[],constraint management_email_notification_routes_key_check check(notification_key in ('attendance-confirmations','corporate-enquiry','new-review-alert','invoice-request-reminders','secret-guest-list','new-waitlist-enquiry','daily-waitlist-reminder')));
    create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  for(const key of Object.keys(ids)){
    const role={id:crypto.randomUUID(),name:key==="fatima"?"Box Office Staff":"Super Admin",role_permissions:[]};
    const bindings=key==="owner"?[{auth_user_id:users[key],authority:"platform-owner"}]:[];
    await query("insert into staff_profiles values($1,$2,true,$3,$4,$5,ARRAY['all'],$6::jsonb,$7::jsonb)",[ids[key],users[key],`Fictional ${key} reviewer`,`${key}@example.invalid`,role.id,JSON.stringify(role),JSON.stringify(bindings)]);
    await query("insert into admin_policy_acceptances(staff_profile_id,policy_key,policy_version) values($1,'admin-ip-undertaking','ADMIN-IP-UNDERTAKING-V1')",[ids[key]]);
  }
  await query("insert into platform_owner_bindings values($1,$2,'platform-owner')",[ids.owner,users.owner]);
  await query("insert into platform_preferences values('system_maintenance',$1::jsonb,1)",[JSON.stringify({staff:{enabled:false},public:{enabled:false}})]);
  await db.exec(fs.readFileSync("supabase/migrations/20261225080000_booking_verification_and_scam_reports.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migrations/20261225100000_scam_register_review_and_preview_access.sql","utf8"));
  const allowed=new Set(["staff_profiles","admin_policy_acceptances","platform_preferences","management_email_notification_routes","booking_verification_preview_records","booking_verification_challenges","booking_verification_sessions","verification_module_settings","verification_module_activity","verification_preview_access","scam_case_access","scam_reports","scam_report_evidence","scam_report_activity"]);
  const rpc=new Set(["consume_booking_verification_code","submit_scam_report","reserve_scam_evidence","configure_verification_module","configure_verification_preview_access","verification_staff_access","search_scam_reports","update_scam_report_atomic","review_scam_report_atomic"]);
  const server=http.createServer(async(req,res)=>{
    requests++; const url=new URL(req.url,`http://127.0.0.1:${port}`);
    function send(data,status=200){res.writeHead(status,{"Content-Type":"application/json","Access-Control-Allow-Origin":"http://127.0.0.1:4197","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Expose-Headers":"content-range","Cache-Control":"no-store"});res.end(JSON.stringify(data));}
    try{
      if(req.method==="OPTIONS"){send({});return;}
      if(url.pathname==="/_fixture/fail-next-update"){failNextRpc="review_scam_report_atomic";return send({armed:true});}
      if(url.pathname==="/_fixture/fail-next-feedback"){failNextFeedback=true;return send({armed:true});}
      if(url.pathname==="/_fixture/session"){
        const key=url.searchParams.get("reviewer")||"owner";if(!users[key])return send({},404);
        return send({access_token:tokens[key],refresh_token:"fictional-refresh-token",expires_at:Math.floor(Date.now()/1000)+86400,expires_in:86400,token_type:"bearer",user:{id:users[key],email:`${key}@example.invalid`,app_metadata:{},user_metadata:{}}});
      }
      if(url.pathname==="/_fixture/summary")return send({requests,bookings:(await query("select count(*)::int n from bookings"))[0].n,
        reports:await query("select dataset,count(*)::int count from scam_reports group by dataset"),objects:objects.size});
      if(url.pathname==="/auth/v1/user"){
        const key=Object.keys(tokens).find(k=>req.headers.authorization===`Bearer ${tokens[k]}`);
        return key?send({id:users[key],email:`${key}@example.invalid`,app_metadata:{},user_metadata:{}}):send({message:"Invalid fictional session"},401);
      }
      if(req.headers.apikey!==serviceKey)return send({message:"Fixture service access required"},403);
      if(url.pathname.startsWith("/storage/v1/object/")){
        const key=decodeURIComponent(url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/,""));
        if(req.method==="POST"||req.method==="PUT"){objects.set(key,await body(req));return send({Key:key});}
        const bytes=objects.get(key);if(!bytes)return send({message:"Object missing"},404);
        res.writeHead(200,{"Content-Type":key.endsWith(".png")?"image/png":"application/octet-stream"});return res.end(bytes);
      }
      if(!url.pathname.startsWith("/rest/v1/"))return send({message:"Unsupported fixture path"},404);
      const endpoint=url.pathname.slice(9);
      if(endpoint.startsWith("rpc/")){
        const name=endpoint.slice(4),input=JSON.parse(await body(req,32000));
        if(name==="check_platform_rate_limit")return send({allowed:true,retry_after_seconds:0});
        if(!rpc.has(name))throw Error("UNPLANNED_FIXTURE_RPC");
        if(failNextRpc===name){failNextRpc="";throw Error("Fictional transient database failure");}
        const keys=Object.keys(input);const rows=await query(`select ${identifier(name)}(${keys.map((k,i)=>`${identifier(k)}=>$${i+1}`).join(",")}) result`,keys.map(k=>typeof input[k]==="object"&&input[k]!==null?JSON.stringify(input[k]):input[k]));
        return send(rows[0].result);
      }
      if(!allowed.has(endpoint))throw Error("UNPLANNED_FIXTURE_TABLE");
      const args=[],conditions=[];
      for(const [key,value]of url.searchParams){
        if(["select","limit","offset","order","on_conflict"].includes(key))continue;
        const match=value.match(/^(eq|gt|in)\.(.*)$/s);if(!match)throw Error("FIXTURE_FILTER");
        const column=key.includes("->>")?`${identifier(key.split("->>")[0])}->>'${key.split("->>")[1]}'`:identifier(key);
        if(match[1]==="in"){const items=match[2].replace(/^\(|\)$/g,"").split(",");conditions.push(`${column} in (${items.map(v=>{args.push(v);return "$"+args.length;}).join(",")})`);}
        else {args.push(match[2]);conditions.push(`${column}${match[1]==="eq"?"=":">"}$${args.length}`);}
      }
      const where=conditions.length?" where "+conditions.join(" and "):"";
      let rows;
      if(req.method==="PATCH"){
        const data=JSON.parse(await body(req,32000));const pairs=Object.keys(data).map(key=>{args.push(data[key]);return `${identifier(key)}=$${args.length}`;});
        rows=await query(`update ${identifier(endpoint)} set ${pairs.join(",")}${where} returning *`,args);
      }else if(req.method==="POST"){
        const data=JSON.parse(await body(req,32000));const keys=Object.keys(data);const values=keys.map(k=>typeof data[k]==="object"&&data[k]!==null?JSON.stringify(data[k]):data[k]);
        if(endpoint==="verification_module_activity"&&data.action==="preview-feedback-submitted"&&failNextFeedback){failNextFeedback=false;throw Error("Fictional feedback database failure");}
        const conflict=req.headers.prefer?.includes("ignore-duplicates")?` on conflict (${(url.searchParams.get("on_conflict")||"id").split(",").map(identifier).join(",")}) do nothing`:"";
        rows=await query(`insert into ${identifier(endpoint)}(${keys.map(identifier).join(",")}) values(${keys.map((_,i)=>"$"+(i+1)).join(",")})${conflict} returning *`,values);
      }else{
        const count=(await query(`select count(*)::int n from ${identifier(endpoint)}${where}`,args))[0].n;
        const order=url.searchParams.get("order");const sort=order?" order by "+order.split(",").map(v=>{const [k,d]=v.split(".");return identifier(k)+(d==="desc"?" desc":" asc");}).join(","):"";
        const offset=Number(url.searchParams.get("offset")||0),limit=Math.min(1000,Number(url.searchParams.get("limit")||1000));
        rows=await query(`select * from ${identifier(endpoint)}${where}${sort} limit ${limit} offset ${offset}`,args);
        res.setHeader("Content-Range",`${offset}-${offset+rows.length-1}/${count}`);
        if(endpoint==="scam_report_activity")rows=rows.map(r=>({...r,actor:r.actor_id?{full_name:"Fictional authorised reviewer"}:null}));
        if(endpoint==="staff_profiles"&&url.searchParams.get("select")?.includes("preview:"))for(const row of rows){
          row.preview=await query("select staff_profile_id from verification_preview_access where staff_profile_id=$1",[row.id]);
          row.live=await query("select staff_profile_id from scam_case_access where staff_profile_id=$1",[row.id]);
        }
        if(endpoint==="verification_module_activity"&&url.searchParams.get("select")?.includes("reviewer:"))for(const row of rows)
          row.reviewer=(await query("select full_name from staff_profiles where id=$1",[row.actor_id]))[0];
        if(endpoint==="scam_report_evidence" && url.searchParams.get("select")?.includes("report:")) {
          for(const row of rows) row.report=(await query("select dataset from scam_reports where id=$1",[row.report_id]))[0];
        }
      }
      if(req.headers.accept?.includes("application/vnd.pgrst.object+json"))return rows.length===1?send(rows[0]):send({code:"PGRST116",details:`The result contains ${rows.length} rows`,message:"JSON object requested, multiple (or no) rows returned"},406);
      return send(rows);
    }catch(error){send({message:error.message,code:error.code||"FIXTURE_ERROR"},400);}
  });
  server.listen(port,"127.0.0.1",()=>console.log(`Fictional-only SQL fixture transport http://127.0.0.1:${port}; no Production connection.`));
  async function stop(){server.close();await db.close();process.exit(0);}process.on("SIGTERM",stop);process.on("SIGINT",stop);
}
start().catch(e=>{console.error(e);process.exitCode=1;});
