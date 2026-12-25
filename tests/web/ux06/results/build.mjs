import {build} from "vite";
import {writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";

// The mode backup verifier shares a module with the XLSX writer. This read-only
// stand never writes workbooks. Avoid shipping unused ExcelJS initialization.
const [{output}]=await build({
  configFile:false,publicDir:false,define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{target:"es2022",minify:false,write:false,
    rolldownOptions:{treeshake:{moduleSideEffects:id=>!id.includes("/node_modules/exceljs/")}},
    lib:{entry:"tests/web/ux06/results/stand.tsx",formats:["iife"],name:"Vsz064"}}
});
const js=output.find(x=>x.type==="chunk");
const css=output.find(x=>x.fileName.endsWith(".css"));
if(!js || !css || output.length!==2 || js.imports.length || js.dynamicImports.length) throw Error("Unexpected external dependency");
const packages=[...new Set(Object.keys(js.modules).filter(p=>p.includes("/node_modules/")).map(p=>p.split("/node_modules/").at(-1))
  .filter(p=>!p.includes("/src/") && !p.includes("/tests/") && !p.startsWith("/") && p.includes("/"))
  .map(p=>p.split("/")[0]))];
const allowed=new Set(["react","scheduler","react-dom","saxes","xmlchars"]);
if(packages.some(k=>!allowed.has(k)))throw Error("Review bundled dependencies: "+packages.join(", "));
const code=js.code.replace(/<\/script/gi,"<\\/script").replace(/\r\n?/g,"\n");
const digest=createHash("sha256").update(code).digest("base64");
console.log("Stand dependencies",packages.join(", "),"script SHA-256",digest);
await writeFile(process.argv[2]||"stand.html",`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'">
<title>ВСЗ · Оценка результатов · UX-06.4</title><style>${css.source}</style></head>
<body style="margin:0;background:#f8f8f9"><div id="root"></div><script>${code}</script></body></html>`);
