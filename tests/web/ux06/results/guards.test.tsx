// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResultsPane, type Port, type Reply, type Source } from "../../../../src/web/ux06/results";
import { examplePort,linear } from "./fixtures";

let host: HTMLDivElement, root: Root, source: Source;
beforeEach(async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("ResizeObserver",class { observe() {} disconnect() {} });
  host=document.createElement("div");document.body.append(host);
  root=createRoot(host);
  const {snapshot}=await linear(undefined,4);
  source={kind:"legacy",snapshot,selected:"sample-04",select:()=>{}};
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.unstubAllGlobals();});

const show=(port:Port)=>act(()=>root.render(<ResultsPane port={port} source={source}
  selection={null} assessment={null} history={null} legacyReport={<span data-legacy/>}/>));
const find=(s:string)=>host.querySelector<HTMLElement>(s);
const click=async(s:string)=>act(async()=>{
  Array.from(host.querySelectorAll("button")).find(x=>x.textContent===s)!.click();
});

it.each(["Проверить состав протокола","Открыть отчёт PR-C"])("discard late success after version change · %s",async name=>{
  let release!:(r:Reply)=>void;
  const pending=new Promise<Reply>(done=>{release=done;});
  const send=vi.fn(()=>pending);
  show({...examplePort,send});
  await click(name);
  expect(send).toHaveBeenCalledOnce();
  show({...examplePort,stamp:"s11",send});
  await act(async()=>release({status:"applied",stamp:"s10",issues:[]}));
  expect(find("[data-preview],[data-legacy]")).toBeNull();
  expect(find("[data-total]")).toBeTruthy();
});
it("V10 late refusal targets the right field, hides issuance even with 4/4",async()=>{
  const issue={code:"F01",reason:"Коэффициент расширения шкалы",fix:"Проверьте запись 0,,5",
    target:{tab:"T04" as const,fieldId:"expansion",cell:null,point:null}};
  const send=vi.fn(async()=>({status:"blocked" as const,stamp:"s10",issues:[issue]}));
  show({...examplePort,send});
  await click("Проверить состав протокола");
  expect(send).toHaveBeenCalledWith({type:"preview",key:examplePort.key,stamp:"s10",payload:null});
  expect(find("[role=alert]")?.textContent).toContain(issue.fix);
  expect(find("[data-preview]")).toBeNull();
  show({...examplePort,send,stamp:"s11",pendingCount:1,blocks:{preview:[issue]}});
  await click("Открыть отчёт PR-C");
  expect(send).toHaveBeenCalledOnce();
  expect(find("[data-legacy]")).toBeNull();
});
it("V3 legacy sends one address and one return target",async()=>{
  const send=vi.fn(examplePort.send);
  show({...examplePort,send});
  await click("К выбору метода · раздел 4");
  expect(send).toHaveBeenCalledExactlyOnceWith({
    type:"go",key:examplePort.key,stamp:"s10",payload:{
      target:{tab:"T04",fieldId:"u/method",point:null,cell:null},
      back:{tab:"T07",fieldId:"uncertainty",point:null,cell:null}
    }
  });
});
it("never reopens a preview or an embedded report from an earlier stamp",async()=>{
  show(examplePort);
  await click("Проверить состав протокола");
  await click("Открыть отчёт PR-C");
  expect(find("[data-preview]")).toBeTruthy();
  expect(find("[data-legacy]")).toBeTruthy();
  show({...examplePort,stamp:"s11"});
  expect(find("[data-preview],[data-legacy]")).toBeNull();
  show({...examplePort,stamp:"s12",plan:"proposed"});
  expect(find("[data-total],[data-preview],[data-legacy]")).toBeNull();
});
