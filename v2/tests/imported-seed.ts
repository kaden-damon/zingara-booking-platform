import assert from 'node:assert/strict';
import {importedFixture} from './imported-fixture';
assert.equal(process.env.Z2_QA,'1');
assert.notEqual(process.env.Z2_MEMORY,'1');
assert.equal(process.argv[2],'isolated-browser');
importedFixture();
