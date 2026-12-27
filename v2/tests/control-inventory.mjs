// Structural coverage for the navigation acceptance gate. Browser checks cover
// actual visibility, grants, focus, transitions and data-dependent outcomes.
import ts from 'typescript';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const routes=new Set(),counts={},controls=[],unwired=[],paths=new Set();
const files=fs.readdirSync('app',{recursive:true}).filter(path=>/\.tsx?$/.test(path));
for(const path of files){
  if(/(^|\/)(page\.tsx|route\.ts)$/.test(path))routes.add('/'+path.replace(/(^|\/)(page\.tsx|route\.ts)$/,''));
}
for(const path of files){
  const source=ts.createSourceFile(path,fs.readFileSync('app/'+path,'utf8'),ts.ScriptTarget.Latest,true);
  function walk(node,form=false){
    if(ts.isJsxElement(node)&&['form','Form'].includes(node.openingElement.tagName.getText(source)))form=true;
    if(ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)){
      const tag=node.tagName.getText(source);
      const props=new Map(node.attributes.properties.map(prop=>ts.isJsxAttribute(prop)?
        [prop.name.getText(source),prop.initializer?.getText(source)??true]:['spread',true]));
      const at=path+':'+(1+source.getLineAndCharacterOfPosition(node.getStart(source)).line);
      if(['Link','Destination','a','button','summary','form','Form','input','textarea','select','dialog','details','option'].includes(tag)||props.has('onClick')||['"tab"','"button"','"switch"','"link"'].includes(props.get('role'))){
        counts[tag]=(counts[tag]??0)+1;
        controls.push({at,tag,props:[...props.keys()]});
        if(!props.has('spread')){
          if(['Link','a','Destination'].includes(tag)&&(!props.has('href')||['""','"#"'].includes(props.get('href'))))unwired.push(at+' link');
          if(tag==='button'&&props.get('disabled')!==true&&!props.has('onClick')&&!props.has('form')&&(!form||props.get('type')==='"button"'))unwired.push(at+' button');
          if(tag==='form'&&!props.has('action')&&!props.has('onSubmit')&&props.get('method')!=='"get"')unwired.push(at+' form');
        }
      }
    }
    if(ts.isStringLiteralLike(node)&&/^\/[a-z0-9/-]+(?:$|[?#])/i.test(node.text)){
      let target=node.text.split(/[?#]/)[0];
      // Resolve local suffixes against their module's declared endpoint.
      if(!routes.has(target)){
        const prefix=source.text.match(/const (?:path|endpoint)='([^']+)'/)?.[1];
        if(prefix&&routes.has(prefix+target))target=prefix+target;
      }
      if(!target.startsWith('/brand/'))paths.add(target);
    }
    ts.forEachChild(node,child=>walk(child,form));
  }
  walk(source);
}
const unknown=[...paths].filter(path=>!routes.has(path)&&!path.endsWith('/'));
console.log({pages:[...routes].filter(path=>!path.startsWith('/api/')).length,files:files.length,controls:controls.length,counts,unwired,unknown});
assert.ok(!unwired.length&&!unknown.length);
