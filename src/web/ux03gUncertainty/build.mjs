import {build} from "vite";
import {writeFile} from "node:fs/promises";
const [{output}]=await build({
  configFile:false,mode:"production",publicDir:false,
  define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{target:"es2022",write:false,lib:{entry:"src/web/ux03gUncertainty/stand.tsx",formats:["iife"],name:"VszU10"}},
});
const js=output.find(x=>x.type==="chunk");
const css=output.find(x=>x.type==="asset" && x.fileName.endsWith(".css"));
if(!js||!css||output.length!==2||js.imports.length||js.dynamicImports.length) throw Error("Unexpected dependency");
await writeFile(process.argv[2]||"VSZ_UX-03G10_STAND_v01.html",`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'">
<title>ВСЗ · Неопределённость измерений</title><style>${css.source}</style></head>
<body style="margin:0;background:#f1f5f9"><div id="root"></div><script>${js.code.replace(/<\/script/gi,"<\\/script")}</script></body></html>`);
