/* eslint-disable @typescript-eslint/no-require-imports -- Existing compiler-based isolated test loading, without starting other suites. */
const fs=require("node:fs"),path=require("node:path"),ts=require("typescript"),{pathToFileURL}=require("node:url");
for(const extension of [".ts",".tsx"])require.extensions[extension]=(module,filename)=>{
  const compiled=ts.transpileModule(fs.readFileSync(filename,"utf8"),{fileName:filename,
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,jsx:ts.JsxEmit.ReactJSX},
    transformers:{before:[context=>{
      const visit=node=>ts.isStringLiteral(node)&&node.text.startsWith("@/")?ts.factory.createStringLiteral(path.resolve("src",node.text.slice(2))):
        ts.isPropertyAccessExpression(node)&&node.name.text==="url"&&ts.isMetaProperty(node.expression)?ts.factory.createStringLiteral(pathToFileURL(filename).href):ts.visitEachChild(node,visit,context);
      return source=>ts.visitNode(source,visit);
    }]},
  });module._compile(compiled.outputText,filename);
};
