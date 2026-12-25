import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
export async function resolve(specifier, context, next) {
  let candidate;
  if (specifier.startsWith("@/")) candidate = path.resolve("src", specifier.slice(2));
  else if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) candidate = fileURLToPath(new URL(specifier, context.parentURL));
  if (candidate) {
    for (const extension of ["", ".ts", ".tsx", ".js"]) {
      const filename = candidate + extension;
      if (fs.existsSync(filename) && fs.statSync(filename).isFile()) return { url: pathToFileURL(filename).href, shortCircuit: true };
    }
  }
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".json")) return { format: "module", shortCircuit: true,
    source: `export default ${JSON.stringify(JSON.parse(fs.readFileSync(fileURLToPath(url), "utf8")))};` };
  if (url.startsWith("file:") && /\.tsx?$/.test(url)) return {
    format: "module", shortCircuit: true,
    source: ts.transpileModule(fs.readFileSync(fileURLToPath(url), "utf8"), { fileName: fileURLToPath(url),
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText,
  };
  return next(url, context);
}
