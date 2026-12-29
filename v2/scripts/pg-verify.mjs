// Run from the isolated checkout with Node 24 and the existing local fixture.
// Default WASM fixture or an optional private, socket-only server.
import {database,nativeDatabase} from './pg-release.mjs';
import {verifySnapshot} from './pg-snapshot.mjs';
import {verifyPrivateAccess,assertPrivateAccess} from './pg-private-access.mjs';
import {inspectRelease} from './pg-catalogue.mjs';

const native=process.argv[2]==='--private-socket';
const pg=native?await nativeDatabase():await database();
try {
  console.log('Reconstructed DDL with known gaps',await inspectRelease(pg));
  console.log('Offline catalogue repeatability',await verifySnapshot(pg));
  console.log('Isolated database access',await verifyPrivateAccess(pg));
  const {verifyDispatch}=await import('./pg-dispatch.mjs');
  const {verifyAuthority}=await import('./pg-authority.mjs');
  console.log('Named route binding',await verifyDispatch(pg));
  console.log('Synthetic authority cases',await verifyAuthority(pg));
  console.log('Post-financial access',await assertPrivateAccess(pg));
  console.log('Offline release checks passed.',native?'Private native concurrency verified.':'Single-session WASM only.','Hosted DDL, grants and identity remain unverified.');
} catch (error) {
  // Avoid reporting SQL payloads, profile keys and PostgreSQL context text.
  if(error.code==='P0001'&&/^[\w-]+$/.test(error.message))console.error('Guard',error.message);
  const location=error.stack?.split('\n').map(line=>line.match(/pg-[a-z-]+\.mjs:\d+:\d+/)?.[0]).filter(Boolean).join(' ');
  console.error('Offline fixture failed',error.code ?? 'unexpected error',location ?? 'setup');
  process.exitCode=1;
} finally {
  await pg.close();
}
