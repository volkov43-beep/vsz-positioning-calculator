// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MeasurementPane, type Cell, type Command, type Port, type Reply } from "../../../../src/web/ux06/measure";
import { Matrix, type Reading } from "../../../../src/web/ux06/measure/Matrix";
import { blockedBy } from "../../../../src/web/ux06/measure/contract";
import { PlanEdits } from "../../../../src/web/ux03gPlan/edits";

type Vector={id:string;branch:Port["branch"];currentStamp:string;request:Command;reply:Reply};
const source=process.env.UX06_PLAN;
const samples:{port:Omit<Port,"send">;cases:Vector[]}|null=source?
  JSON.parse(readFileSync(join(source,"vectors.json"),"utf8")):null;
const vector=(id:string)=>samples!.cases.find(c=>c.id===id)!;
let root:Root, host:HTMLDivElement;
beforeEach(()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.unstubAllGlobals();});
function render(port:Port,selection:Cell) {
  const count=port.branch==="legacy"?11:17, repeats=count===11?5:1;
  const cells:Reading[]=[];
  for(let repeat=1;repeat<=repeats;repeat++) for(let i=0;i<count*2;i++) {
    const index=Math.floor(i/2),a=i+3;
    const address=(a>26?"A":"")+String.fromCharCode(65+(a-1)%26)+(repeat+3);
    cells.push({address,id:"test-"+address,index,positionId:"sample-"+String(index+1).padStart(2,"0"),
      direction:i%2?"up":"down",repeat,target:String(index),unit:"um",problem:"",raw:"0.000"});
  }
  const noop=()=>{};
  act(()=>root.render(<MeasurementPane port={port} selection={selection} controls={null} exchange={null}
    grid={<Matrix port={port} cells={cells} repeats={repeats} sides={2} targetUnit="mm" heading="X"
      detail={null} change={noop} save={noop} run={noop} check={noop}/>}/>));
}
for(const [id,address] of [["V1","I6"],["V9","AJ4"]]) it.runIf(samples)(id+" go → "+address+" → return",()=>{
  const {request,branch,currentStamp,reply}=vector(id);
  if(request.type!=="go") throw Error();
  const send=vi.fn(async (_message:Command)=>reply);
  const port={...samples!.port,branch,stamp:currentStamp,key:request.key,send};
  const cell=request.payload.target.cell!;
  render(port,cell);
  expect(document.activeElement?.getAttribute("data-cell")).toBe(address);
  expect(request.payload.back?.point).toMatchObject(cell);
  act(()=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent?.includes("к источнику"))!.click());
  expect(send).toHaveBeenCalledWith(id==="V1"?vector("V2").request:
    {type:"return",key:request.key,stamp:currentStamp,payload:null});
  render(port,{...cell,positionId:"missing"});
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("недоступен");
});
it.runIf(samples)("22 ряда × 5 адресов и возврат к каждому исходному полю",()=>{
  const port={...samples!.port,send:async()=>vector("V1").reply};
  const addresses=new Set<string>();
  for(let i=0;i<22;i++) for(let repeat=1;repeat<=5;repeat++) {
    render(port,{repeat,direction:i%2?"up":"down",positionId:"sample-"+String(1+Math.floor(i/2)).padStart(2,"0")});
    const address=document.activeElement?.getAttribute("data-cell");
    expect(address).toBe(String.fromCharCode(67+i)+(repeat+3));
    addresses.add(address!);
  }
  expect(addresses.size).toBe(110);
},30000);
it.runIf(samples)("V6 · Escape не восстанавливает старое поколение",()=>{
  const {request,currentStamp,reply}=vector("V6");
  const edits=new PlanEdits("test-a");
  const stamp=()=>"s"+(10+edits.version());
  expect(stamp()).toBe(request.stamp);
  edits.coordinate("sample-01","0,,5");
  const port={...samples!.port,stamp:stamp(),pendingCount:1,send:async()=>reply};
  for(const op of ["blank","compare","applyImport"] as const) expect(blockedBy(port,op)).not.toBe("");
  edits.coordinate("sample-01",null);
  expect(edits.firstPosition).toBeUndefined();
  expect(stamp()).toBe(currentStamp);
  expect(request.stamp).not.toBe(stamp());
  expect(reply).toMatchObject({status:"stale",stamp:stamp()});
  expect(blockedBy({...port,pendingCount:0,stamp:stamp()},"compare")).toBe("");
});
