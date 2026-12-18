// @vitest-environment jsdom
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "../../../src/web/Editor";
import { draft } from "../../../src/web/model";
import { PlanEdits } from "../../../src/web/ux03gPlan/edits";
import { freshSession } from "../../../src/web/planModel";

let root:Root, host:HTMLDivElement;
beforeEach(()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  host=document.createElement("div");
  document.body.append(host);
  root=createRoot(host);
});
afterEach(()=>{
  act(()=>root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const input = (id:string) => host.querySelector<HTMLInputElement>("#"+id+"-targetMm")!;
function write(id:string,raw:string) {
  act(()=>{
    const el=input(id);
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(el,raw);
    el.dispatchEvent(new InputEvent("input",{bubbles:true}));
  });
}
function key(id:string,key:string) {
  act(()=>{ input(id).dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true})); });
}
function open() {
  const req=draft(true), session=freshSession(), edits=new PlanEdits(req.trialId);
  req.inputs.positions[0].targetMm="10";
  const change=vi.fn();
  function Harness({plan}:{plan:boolean}) {
    useSyncExternalStore(edits.subscribe,edits.version);
    return <>
      <button data-excel-action="" id="xls">XLSX</button>
      <Editor edits={edits} planOnly={plan} observations={<span/>} inputs={req.inputs}
        selected="p01" select={()=>{}} mobile={false} change={change} add={()=>{}} remove={()=>{}}
        focusInput={()=>{}} blocked={()=>{}} check={()=>{}} run={()=>{}} stale={false} busy={false}/>
    </>;
  }
  function show(plan:boolean) { act(()=>root.render(<Harness key={String(plan)} plan={plan}/>)); }
  show(true);
  const reason=()=>edits.reason(req,session);
  return {change,edits,show,reason};
}

for (const [a,b] of [["p01","p02"],["p02","p01"]]) {
  it.each(["Escape","Enter"])("keeps "+a+" outstanding after %s in "+b, action=>{
    const {change,show,reason}=open();
    const original=input(a).value;
    write(a,"11,");
    act(()=>host.querySelector<HTMLButtonElement>("#xls")!.focus());
    write(b,action==="Escape" ? "101," : input(b).value+".00");
    key(b,action);
    expect(change).toHaveBeenCalledTimes(action==="Enter"?1:0);
    expect(reason()).toContain(a);
    expect(input(a).value).toBe("11,");
    show(false);
    expect(input(a).value).toBe("11,");
    show(true);
    expect(input(a).value).toBe("11,");
    key(a,"Escape");
    expect(input(a).value).toBe(original);
    expect(reason()).toBe("");
  });
}
it.each(["","0", "0,", "-", "1e-", "11,"])("retains raw text %j across unmount, distinguishes empty from cancelled",raw=>{
  const {edits,show,reason}=open();
  write("p01",raw);
  act(()=>host.querySelector<HTMLButtonElement>("#xls")!.focus());
  show(false);
  expect(input("p01").value).toBe(raw);
  expect(edits.raw("p01")).toBe(raw);
  expect(reason()).toContain("p01");
  if (raw!=="0") {
    key("p01","Enter");
    expect(reason()).toContain("p01");
  }
  key("p01","Escape");
  expect(edits.raw("p01")).toBeUndefined();
  expect(reason()).toBe("");
});

it("does not forget the first incomplete target when the second returns to its original spelling",()=>{
  const {edits,reason}=open();
  const original=input("p02").value;
  write("p01","11,");
  write("p02","101,");
  expect(edits.raw("p01")).toBe("11,");
  expect(edits.raw("p02")).toBe("101,");
  write("p02",original);
  expect(edits.raw("p02")).toBeUndefined();
  expect(reason()).toContain("p01");
  expect(reason()).not.toContain("p02");
});
