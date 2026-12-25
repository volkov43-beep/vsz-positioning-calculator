import { build } from "vite";
import { resolve } from "node:path";
await build({configFile:false,base:"./",build:{
  outDir:resolve(process.argv[2]||"dist-ux063"),target:"es2022",emptyOutDir:false,
  rolldownOptions:{input:resolve("tests/web/ux06/measure/index.html")}
}});
