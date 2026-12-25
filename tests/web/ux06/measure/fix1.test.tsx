// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { ModeGrid } from "../../../../src/web/ux03gModes/ModeGrid";
import { makePassport } from "../../../../src/web/ux03gModes/passport";
import { acceptPlan } from "../../../../src/storage/modeTrial";
import { propose } from "../../../../src/planning/ux03gModes";
import { snapshotDigest } from "../../../../src/core/snapshot";
import { specimen } from "../../../planning/ux03gModes/specimen";
import { PlanPane, type Port } from "../../../../src/web/ux06/measure";
import { Extended } from "./mode";

const status={label:"",reasons:[]};
const port:Port={key:"test",stamp:"v",branch:"mode",busy:false,label:"X",plan:"saved",pendingCount:0,drafts:[],
  blocks:{},statuses:{calculation:status,method:status,document:status,conformity:status,uncertainty:status},
  send:async()=>({status:"applied",stamp:"v",issues:[]})};
// Only the stand frame is replaced. The draft owner and the profile selector are real.
vi.mock("./stand",()=>({entry:"deviation",profile:"linear-short",
  Frame:({children}:{children:(x:{port:Port;tab:string})=>ReactNode})=>children({port,tab:"T05"})}));
let host:HTMLDivElement, root:Root;
beforeEach(()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("crypto",webcrypto);
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();});
const at=(s:string)=>host.querySelector<HTMLElement>(s)!;
const press=(caption:string)=>act(()=>Array.from(host.querySelectorAll("button")).find(x=>x.textContent?.startsWith(caption))!.click());

for(const kind of ["linear-short","rotary-short"] as const)
  for(const entry of ["deviation","achieved"] as const)
    it("R1 · "+kind+" "+entry+" · D4, C5, повтор и исправление",async()=>{
      const passport=makePassport(), spec=specimen(kind,"2016");
      const plan=propose({...spec,passportDigest:await snapshotDigest(passport),entry,
        sourceUnit:entry==="achieved"?(kind==="linear-short"?"mm":"deg"):spec.sourceUnit});
      let trial=await acceptPlan(plan,passport);
      const origin=trial.rows.map((r,i)=>{
        const raw=entry==="achieved"?plan.positions[i].target:"0.000";
        return {...r,down:Array<string>(5).fill(raw),up:Array<string>(5).fill(raw)};
      });
      const rows=structuredClone(origin);
      rows[0].up[0]="0,,5";rows[0].down[1]="";
      const calculate=vi.fn(),notify=vi.fn();
      function render() {
        trial={...trial,rows:structuredClone(rows)};
        act(()=>root.render(<ModeGrid port={port} trial={trial} notify={notify} calculate={calculate}
          edit={()=>{}} save={()=>{}}/>));
      }
      function verify(address:string,side:string,n:number) {
        const el=at('[data-cell="'+address+'"]');
        expect(document.activeElement).toBe(el);
        const text=notify.mock.lastCall![0] as string;
        expect(text).toContain(address);
        expect(text).toContain(side+" · подход "+n);
        expect(text).toContain(el.title);
        expect(el.getAttribute("aria-label")).toContain(address+" · № 1 "+side+" · подход "+n);
        expect(el.getAttribute("aria-invalid")).toBe("true");
        expect(at("#m-address").textContent).toContain(address);
        expect(Array.from(host.querySelectorAll("button")).find(b=>b.textContent?.startsWith(address+" · "))?.textContent).toContain(el.title);
        expect(calculate).not.toHaveBeenCalled();
      }
      render();
      for(const caption of ["Проверить ввод","Рассчитать","Проверить ввод"]) {
        press(caption);verify("D4","↑",1);
      }
      press("Пропуски");verify("C5","↓",2);press("Пропуски");verify("D4","↑",1);
      rows[0].up[0]=origin[0].up[0];render();press("Рассчитать");verify("C5","↓",2);
      rows[0].down[1]=origin[0].down[1];render();press("Рассчитать");
      expect(calculate).toHaveBeenCalledTimes(1);expect(rows).toEqual(origin);
    });
function write(key:string,value:string) {
  const el=at('[data-field="'+key+'"]');
  act(()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value")!.set!.call(el,value);
    el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));
  });
}
const read=(key:string)=>(at('[data-field="'+key+'"]') as HTMLInputElement).value;
for(const decision of [false,true]) it("R2 · смена профиля · "+(decision?"подтверждение":"отмена"),()=>{
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(decision);
  act(()=>root.render(<Extended/>));
  write("axisName","Х-17");write("travelSource","Паспорт ВСЗ-123");write("targets","1.000\n2,000\n23.5");
  expect(confirm).not.toHaveBeenCalled();
  write("kind","rotary-short");expect(confirm).toHaveBeenCalledTimes(1);
  expect(["kind","axisName","travelSource","targets"].map(read)).toEqual(decision?
    ["rotary-short","C","",""]:["linear-short","Х-17","Паспорт ВСЗ-123","1.000\n2,000\n23.5"]);
});
it("UX1 · один обмен и переход раньше настроек",()=>{
  const issue=vi.fn();
  act(()=>root.render(<PlanPane port={{...port,branch:"legacy"}} planner={null} editor={<div id="settings"/>}
    controls={null} basis={null} exchange={<button onClick={issue}>XLSX</button>}/>));
  const buttons=Array.from(host.querySelectorAll("button"));
  expect(buttons).toHaveLength(2);
  for(const b of buttons) expect(b.compareDocumentPosition(at("#settings")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  press("XLSX");expect(issue).toHaveBeenCalledTimes(1);
});
