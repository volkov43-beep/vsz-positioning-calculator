import {createHash} from "node:crypto";
// Generate only synthetic developer fixtures. No storage or application entry.
import {createServer} from "vite";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
const root=process.argv[2];
if (!root) throw Error("Укажите каталог вне репозитория.");
await mkdir(root,{recursive:true});
const server=await createServer({configFile:false,appType:"custom",server:{middlewareMode:true,ws:false},optimizeDeps:{noDiscovery:true}});
try {
  const {fixture,sample,names}=await server.ssrLoadModule("/src/web/ux03gUncertainty/fixtures.ts");
  const {realSnapshot}=await server.ssrLoadModule("/src/web/ux03gUncertainty/demo.ts");
  const {evaluateUncertainty,serializeBudget,editBudget,blankBudget}=await server.ssrLoadModule("/src/uncertainty/index.ts");
  for(const key of Object.keys(names)) {
    const {context,profile}=key==="deviation"||key==="achieved"?await realSnapshot(key):await fixture(key);
    const b=context.axisKind==="rotary"?blankBudget(context,"SYN"):sample(context,"complete");
    const input=key==="stale"?{...context,inputRevision:2,runId:"run-stale-new"}:context;
    const result=await evaluateUncertainty(input,b,profile);
    await writeFile(join(root,key+".json"),JSON.stringify(result,null,2)+"\n");
    if (key==="section") {
      const confirmed=editBudget(b,1,x=>Object.assign(x.method,{sectionConfirmed:true,sectionBasis:"Учебное соглашение S"}));
      await writeFile(join(root,"section-approved.json"),JSON.stringify(await evaluateUncertainty(context,confirmed,profile),null,2)+"\n");
    }
    if (key==="short") {
      await writeFile(join(root,"restore-short.json"),await serializeBudget(b,profile));
      for (const which of ["table","environment","negative"]) {
        const scene=which==="table" ? {...context,trialId:"synthetic-numeric-A5",runId:"synthetic-A5",inputDigest:createHash("sha256").update("fixture-A.5-independent").digest("hex"),fullTravel:"2000",rangeEnd:"1750",series:Array.from({length:10},(_,i)=>({...context.series[0],positionId:"s"+i}))} : context;
        const r=await evaluateUncertainty(scene,sample(scene,which),profile);
        await writeFile(join(root,which+".json"),JSON.stringify(r,null,2)+"\n");
      }
    }
    console.log(key,Object.values(result.metrics).filter(x=>x.status==="ESTIMATED").length);
  }
} finally {await server.close();}
