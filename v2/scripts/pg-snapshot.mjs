// Independent, offline catalogue comparator. --sql only prints the SELECT for
// an authorised, isolated capture. Export its single "catalogue" JSON value to
// local-evidence/pg-catalogue-<label>.json, then use --compare approved candidate.
// Public schema only. No row data, migration ledger, credentials or raw definitions.
// No database connection parameters. Never self-approve a reconstructed schema.
import assert from 'node:assert/strict';
import {open,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {fileURLToPath} from 'node:url';

const settings='SET LOCAL search_path TO pg_catalog; SET LOCAL timezone TO UTC; SET LOCAL datestyle TO ISO, YMD;';
const query=`
WITH roles AS (
  SELECT oid,rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
), objects AS (
  SELECT c.* FROM pg_class c WHERE c.relnamespace='public'::regnamespace
    AND c.relkind IN ('r','p','v','m','S','f')
), inventory(kind,label,detail) AS (
  SELECT 'schema',n.nspname::text,jsonb_build_array(pg_get_userbyid(n.nspowner),
    (SELECT jsonb_agg(jsonb_build_array(r.rolname,has_schema_privilege(r.oid,n.oid,'USAGE'),
      has_schema_privilege(r.oid,n.oid,'CREATE')) ORDER BY r.rolname) FROM roles r))
    FROM pg_namespace n WHERE n.nspname='public'
  UNION ALL
  SELECT 'role',rolname,jsonb_build_array(rolsuper,rolbypassrls,rolinherit,rolcreaterole,rolcreatedb,
    (SELECT jsonb_agg(pg_get_userbyid(m.roleid) ORDER BY pg_get_userbyid(m.roleid))
      FROM pg_auth_members m WHERE m.member=r.oid))
    FROM pg_roles r WHERE r.oid IN (SELECT oid FROM roles)
  UNION ALL
  SELECT 'relation',c.relname,jsonb_build_array(c.relkind,c.relrowsecurity,c.relforcerowsecurity,
    pg_get_userbyid(c.relowner),c.reloptions,c.relpersistence,
    CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid,true) END,
    (SELECT jsonb_agg(jsonb_build_array(r.rolname,p.perm,has_table_privilege(r.oid,c.oid,p.perm))
      ORDER BY r.rolname,p.perm) FROM roles r CROSS JOIN
      unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','REFERENCES','TRIGGER','TRUNCATE']) p(perm)
      WHERE c.relkind<>'S'))
    FROM objects c
  UNION ALL
  SELECT 'column',c.relname||'.'||a.attname,jsonb_build_array(a.attnum,format_type(a.atttypid,a.atttypmod),
    a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),
    (SELECT jsonb_agg(jsonb_build_array(r.rolname,p.perm,has_column_privilege(r.oid,c.oid,a.attnum,p.perm))
      ORDER BY r.rolname,p.perm) FROM roles r CROSS JOIN
      unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(perm) WHERE c.relkind<>'S'))
    FROM objects c JOIN pg_attribute a ON a.attrelid=c.oid
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE a.attnum>0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'constraint',c.relname||'.'||k.conname,jsonb_build_array(k.contype,k.convalidated,
    k.condeferrable,k.condeferred,pg_get_constraintdef(k.oid))
    FROM objects c JOIN pg_constraint k ON k.conrelid=c.oid
  UNION ALL
  SELECT 'index',c.relname||'.'||n.relname,jsonb_build_array(i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid))
    FROM objects c JOIN pg_index i ON i.indrelid=c.oid JOIN pg_class n ON n.oid=i.indexrelid
  UNION ALL
  SELECT 'trigger',c.relname||'.'||t.tgname,jsonb_build_array(t.tgenabled,pg_get_triggerdef(t.oid))
    FROM objects c JOIN pg_trigger t ON t.tgrelid=c.oid WHERE NOT t.tgisinternal
  UNION ALL
  SELECT 'policy',c.relname||'.'||p.polname,jsonb_build_array(p.polpermissive,p.polcmd,
    (SELECT jsonb_agg(name ORDER BY name) FROM
      (SELECT CASE WHEN roleid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(roleid) END name
        FROM unnest(p.polroles) roleid) allowed),
    pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
    FROM objects c JOIN pg_policy p ON p.polrelid=c.oid
  UNION ALL
  SELECT 'routine',p.proname||'.'||encode(sha256(convert_to(oidvectortypes(p.proargtypes),'UTF8')),'hex'),
    jsonb_build_array(pg_get_functiondef(p.oid),pg_get_userbyid(p.proowner),p.proconfig,p.prosecdef,
      (SELECT jsonb_agg(jsonb_build_array(r.rolname,has_function_privilege(r.oid,p.oid,'EXECUTE'))
        ORDER BY r.rolname) FROM roles r))
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind IN ('f','p','w')
  UNION ALL
  SELECT 'enum',t.typname,jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)
    FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid WHERE t.typnamespace='public'::regnamespace GROUP BY t.typname
)
SELECT jsonb_build_object('format',1,'major',current_setting('server_version_num')::int/10000,
  'objects',jsonb_agg(jsonb_build_array(kind,label,encode(sha256(convert_to(detail::text,'UTF8')),'hex'))
    ORDER BY kind COLLATE "C",label COLLATE "C")) AS catalogue FROM inventory`;

const kinds=['schema','role','relation','column','constraint','index','trigger','policy','routine','enum'];
function index(value) {
  assert.deepEqual(Object.keys(value).sort(),['format','major','objects']);
  assert.equal(value.format,1);
  assert.ok(Number.isInteger(value.major) && value.major>=14);
  assert.ok(Array.isArray(value.objects) && value.objects.length>0);
  const records=new Map();
  for (const tuple of value.objects) {
    assert.ok(Array.isArray(tuple) && tuple.length===3);
    const [kind,label,digest]=tuple;
    assert.ok(kinds.includes(kind));
    assert.ok(typeof label==='string' && /^[a-z0-9_.-]{1,128}$/i.test(label));
    assert.ok(typeof digest==='string' && /^[0-9a-f]{64}$/.test(digest));
    const key=kind+'/'+label;
    assert.ok(!records.has(key),'Duplicate catalogue key');
    records.set(key,digest);
  }
  for (const key of ['schema/public','role/anon','role/authenticated','role/service_role']) {
    assert.ok(records.has(key),'Missing required catalogue boundary');
  }
  return records;
}
function compare(approved,candidate) {
  const left=index(approved),right=index(candidate);
  for (const kind of kinds) assert.ok(approved.objects.some(t=>t[0]===kind),'Incomplete baseline');
  assert.equal(approved.major,candidate.major,'Use a baseline for the same PostgreSQL major');
  const added=[],removed=[],changed=[];
  for (const [key,value] of left) {
    if (!right.has(key)) removed.push(key);
    else if (value!==right.get(key)) changed.push(key);
  }
  for (const key of right.keys()) if (!left.has(key)) added.push(key);
  return {baseline:left.size,matched:left.size-removed.length-changed.length,added,removed,changed};
}

async function capture(pg) {
  return pg.transaction(async tx=>{
    await tx.exec('SET TRANSACTION READ ONLY; '+settings);
    const {rows:[{catalogue}]}=await tx.query(query);
    return catalogue;
  });
}

export async function verifySnapshot(pg) {
  const approved=await capture(pg);
  const later=await capture(pg);
  const count=approved.objects.length;
  assert.deepEqual(compare(approved,later),{baseline:count,matched:count,added:[],removed:[],changed:[]});
  later.objects.find(t=>t[0]==='routine')[2]='0'.repeat(64);
  later.objects.splice(later.objects.findIndex(t=>t[0]==='policy'),1);
  later.objects.push(['relation','qa_extra','1'.repeat(64)]);
  const drift=compare(approved,later);
  assert.deepEqual([drift.added.length,drift.removed.length,drift.changed.length],[1,1,1]);
  later.objects.push(later.objects[0]);
  assert.throws(()=>compare(approved,later),/Duplicate/);
  return {catalogueObjects:count,detectedDriftCases:4};
}

async function read(label) {
  assert.match(label,/^[a-z][a-z0-9-]{0,48}$/);
  const directory=fileURLToPath(new URL('../../local-evidence',import.meta.url));
  assert.equal(await realpath(directory),directory);
  const file=await open(directory+'/pg-catalogue-'+label+'.json',constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=await file.stat();
    assert.ok(stat.isFile() && stat.size<=8_000_000);
    return JSON.parse(await file.readFile('utf8'));
  } finally {await file.close()}
}
if (import.meta.main) {
  const [mode,approved,candidate,...rest]=process.argv.slice(2);
  if (mode==='--sql' && !approved) console.log('BEGIN READ ONLY; '+settings+query+';\nROLLBACK;');
  else if (mode==='--compare' && approved && candidate && approved!==candidate && !rest.length) {
    try {
      const result=compare(await read(approved),await read(candidate));
      console.log(JSON.stringify(result,null,2));
      if (result.added.length || result.removed.length || result.changed.length) process.exitCode=1;
    } catch {
      console.error('Invalid offline catalogue pair. Check labels, schema, roles, duplicate entries and matching PostgreSQL majors.');
      process.exitCode=2;
    }
  } else {
    console.error('Use --sql or --compare approved-label isolated-label');
    process.exitCode=2;
  }
}
