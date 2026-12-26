// Compare the local, independently identified release with the existing route
// matrix. No checkout, remote query, HTTP call, dependency installation or write.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import ts from 'typescript';

const cwd=fileURLToPath(new URL('../../',import.meta.url));
const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:32*1024*1024}).trim();
const release=process.argv[2]||git('rev-parse','refs/remotes/origin/main');
assert.match(release,/^[0-9a-f]{40}$/);
const baseline=git('rev-parse','0d25ca66^{commit}');
assert.equal(git('rev-parse',release+'^{commit}'),release);
const archive=readFileSync(new URL('../../.codex/archive/Z2_INDEX_2026-12-26.md',import.meta.url),'utf8');
const inventory=new Map();
for(const row of archive.split('\n')){
  const match=row.match(/\]\(\.\.\/\.\.\/(src\/app\/.*?\/route\.ts)\) \| ([A-Z, ]+) \| ([A-Z\d ]+) \|/);
  if(!match)continue;
  const path=decodeURIComponent(match[1]);
  assert.ok(!inventory.has(path),'Duplicate '+path);
  inventory.set(path,match[2].split(', ').sort());
}
const files=git('ls-tree','-r','--name-only',release,'src/app').split('\n');
const routes=files.filter(f=>/\/route\.[jt]sx?$/.test(f));
const differences=git('diff','--name-only',baseline,release,'--','.',':(exclude)*.md').split('\n').filter(Boolean);
const methods={};
const gaps=[];
for(const path of routes){
  const source=ts.createSourceFile(path,git('show',release+':'+path),ts.ScriptTarget.Latest,true);
  const exported=new Set();
  function add(name){
    if(/^(GET|HEAD|POST|PATCH|DELETE|PUT|OPTIONS)$/.test(name))exported.add(name);
  }
  for(const node of source.statements){
    if(ts.isExportDeclaration(node)&&node.exportClause&&ts.isNamedExports(node.exportClause))
      node.exportClause.elements.forEach(e=>add(e.name.text));
    if(!node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))continue;
    if(ts.isFunctionDeclaration(node)&&node.name)add(node.name.text);
    if(ts.isVariableStatement(node))node.declarationList.declarations.forEach(d=>add(d.name.getText(source)));
  }
  const found=[...exported].sort();
  for(const method of found)methods[method]=(methods[method]||0)+1;
  if(!found.length||inventory.get(path)?.join()!==found.join())gaps.push({path,recorded:inventory.get(path),found});
  inventory.delete(path);
}
console.log({release,baseline,routes:routes.length,pages:files.filter(f=>/\/page\.[jt]sx?$/.test(f)).length,
  methods,changedOutsideMarkdown:differences,mismatches:gaps,absent:[...inventory.keys()]});
assert.equal(gaps.length+inventory.size,0,'Update the release matrix after inspecting every changed handler.');
assert.equal(differences.length,0,'Review the changed release files against the original baseline and record the functional delta.');
