// From the project root: node tests/web/ux06/shell/build.mjs ../bench.html
import { build } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
if (!process.argv[2]) throw Error("Укажите новый путь для HTML вне репозитория");
const input=fileURLToPath(new URL("./stand.tsx",import.meta.url));
const result=await build({configFile:false,base:"./",build:{write:false,target:"es2022",
  assetsInlineLimit:2000000,cssCodeSplit:false,rolldownOptions:{input,output:{format:"iife",codeSplitting:false}}}});
const out=(Array.isArray(result)?result[0]:result).output;
const chunks=out.filter(f=>f.type==="chunk");
const css=out.filter(f=>f.type==="asset" && f.fileName.endsWith(".css"));
if(chunks.length!==1 || css.length!==1 || out.length!==2) throw Error("Unexpected external resource");
const head=(await readFile(new URL("./index.html",import.meta.url),"utf8")).split("</head>")[0];
let licenses="";
for(const pkg of ["react","react-dom","scheduler"]) licenses+=pkg+"\n"+await readFile("node_modules/"+pkg+"/LICENSE","utf8")+"\n";
await writeFile(process.argv[2],head+"<style>"+css[0].source+"</style></head><body><div id=\"root\"></div><script>"+
  chunks[0].code.replace(/<\/script/gi,"<\\/script")+"</script><details><summary>React · MIT</summary><pre style='white-space:pre-wrap'>"+
  licenses.replaceAll("&","&amp;").replaceAll("<","&lt;")+"</pre></details></body></html>",{flag:"wx"});
