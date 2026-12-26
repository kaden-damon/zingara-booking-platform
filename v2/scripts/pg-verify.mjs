// Run from the isolated checkout with Node 24 and the existing local fixture.
// No connection string or server. Every invocation creates a new WASM database.
import {database} from './pg-release.mjs';
import {verifySnapshot} from './pg-snapshot.mjs';
import {inspectRelease} from './pg-catalogue.mjs';

const pg=await database();
try {
  console.log('Reconstructed DDL with known gaps',await inspectRelease(pg));
  console.log('Offline catalogue repeatability',await verifySnapshot(pg));
  const {verifyDispatch}=await import('./pg-dispatch.mjs');
  const {verifyAuthority}=await import('./pg-authority.mjs');
  console.log('Named route binding',await verifyDispatch(pg));
  console.log('Synthetic authority cases',await verifyAuthority(pg));
  console.log('Offline release checks passed. Hosted DDL, grants, identity and multi-session behaviour remain unverified.');
} catch (error) {
  // Avoid reporting SQL payloads, profile keys and PostgreSQL context text.
  const location=error.stack?.split('\n').find(line=>line.includes('/pg-'))?.match(/pg-[a-z-]+\.mjs:\d+:\d+/)?.[0];
  console.error('Offline fixture failed',error.code ?? 'unexpected error',location ?? 'setup');
  process.exitCode=1;
} finally {
  await pg.close();
}
