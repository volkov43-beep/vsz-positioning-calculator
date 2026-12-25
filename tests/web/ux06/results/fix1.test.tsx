// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { realSnapshot } from "../../../../src/web/ux03gUncertainty/demo";
import { BudgetForm } from "../../../../src/web/ux03gUncertainty/BudgetForm";
import { blankBudget, reading, type Budget, type UContext } from "../../../../src/uncertainty";
import { BudgetPane, ResultsPane, type Point, type Port } from "../../../../src/web/ux06/results";
import { examplePort, linear } from "./fixtures";

let context:UContext, el:HTMLDivElement, root:Root;
beforeAll(async()=>{context=(await realSnapshot("achieved")).context;});
beforeEach(()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("ResizeObserver",class { observe() {} disconnect() {} });
  el=document.createElement("div");document.body.append(el);root=createRoot(el);
});
afterEach(()=>{act(()=>root.unmount());el.remove();vi.unstubAllGlobals();});
function budget() {
  const b=blankBudget(context,"fixture");
  b.readings.L=reading("4,5","м","value","source","basis");
  b.calibration={branch:"absolute",date:"2026-01-01",scope:"trial",certificate:"yes",k:"2"};
  b.setup={basis:"trial",within10:true,resolutionChecked:true};
  Object.assign(b.thermal,{mode:"automatic",trace:"trace",correction:"check",Tp:"inD",Kp:"inD",tpBasis:"T",kpBasis:"K"});
  b.environment={mode:"series",samples:"0;1",minutes:"30",confirmed:true,layout:"test"};
  return b;
}
function show(b:Budget, key:string|null) {
  act(()=>root.render(<BudgetPane port={examplePort} field={key && "u/"+key}
    form={<BudgetForm context={b.context} budget={b} onChange={()=>{throw Error("unexpected write");}}/>}/>));
}
function focused(label:string) {
  const a=document.activeElement!;
  expect(a.closest("label")?.textContent).toContain(label);
  expect(a.closest("details")?.open).toBe(true);
}
const missing:[string,string,(b:Budget)=>void][]=[
  ["L","Длина L · источник",b=>b.readings.L.sourceId="  "],
  ["L","Длина L · основание",b=>b.readings.L.basis=""],
  ["calibration","Область калибровки",b=>b.calibration.scope=""],
  ["setup","Установка в пределах",b=>b.setup.within10=false],
  ["trace","Исходные данные",b=>b.thermal.correction=""],
  ["Tp","Основание для Tₚ",b=>b.thermal.tpBasis=""],
  ["Kp","Основание для Kₚ",b=>b.thermal.kpBasis=""],
  ["layout","Отдельная проверка",b=>b.environment.confirmed=false],
  ["V","Отсчёты среды",b=>b.environment.samples=""],
  ["V","Отсчёты среды",b=>b.environment.samples="1;xx"],
  ["k","Есть сертификат",b=>b.calibration.certificate="unknown"],
  ["k","Коэффициент k",b=>b.calibration.k=""],
  ["trace","Приведение к 20",b=>b.thermal.mode="unknown"],
  ["rtM","Вид диапазона",b=>b.readings.rtM=reading("2","°C","unspecified","s","basis")],
  ["alphaP","α прибора · основание",b=>Object.assign(b.readings.alphaP,{state:"excluded",sourceId:"source",basis:""})],
  ["minutes","Длительность",b=>b.environment.minutes=""],
  ["L","Длина L · м",b=>b.readings.L=reading("0","м","value","s","basis")],
];
it.each(missing)("R1 %s → %s",(key,label,change)=>{
  const b=budget(); change(b);
  const before=JSON.stringify(b);
  show(b,key); focused(label);
  expect(JSON.stringify(b)).toBe(before);
});
it("R1 repeated address steps through both missing parts without moving focus on input",()=>{
  const b=budget();
  b.readings.L.sourceId=b.readings.L.basis="";
  show(b,"L");focused("Длина L · источник");
  b.readings.L.sourceId="new";
  show(b,"L");focused("Длина L · источник");
  show(b,null);show(b,"L");focused("Длина L · основание");
  expect(b.readings.L.raw).toBe("4,5");
});
it.each(["unknown.L","k","V","calibration","D"])("R1 no arbitrary input for ambiguous or inactive %s",key=>{
  const b=budget();b.calibration.branch="manufacturer";b.environment.mode="document";b.environment.samples="";
  show(b,key);
  expect(el.querySelector('[role=status]')).toBeTruthy();
  expect(document.activeElement?.matches("input,select,textarea")).toBe(false);
});
it("R1 delayed form and method confirmation",async()=>{
  act(()=>root.render(<BudgetPane port={examplePort} field="u/L" form={<span/>}/>));
  const b=budget();b.readings.L.basis="";
  await act(async()=>show(b,"L"));
  focused("Длина L · основание");
});
const cases:[number,string,string,Point["direction"],number|null,"up"|"down",number][]=[
  [1,"mean","meanDown","down",null,"up",3],
  [1,"mean","meanUp","up",null,"down",3],
  [0,"raw","rawDown","down",1,"down",5],
  [0,"raw","rawDown","down",1,"up",4],
  [2,"bounds","upperDown","down",null,"up",3],
  [2,"bounds","lowerUp","up",null,"down",2],
  [3,"meanBoth","meanBoth","both",null,"up",3],
  [4,"reversal","Bi","both",null,"down",2],
  [5,"repeatability","Ri","both",null,"up",1],
];
it.each(cases)("R2 view %i · %s %s preserves Point (%s %s) while opening %s %i",
  async(view,metric,series,direction,repeat,to,j)=>{
    const {snapshot}=await linear();
    const send=vi.fn(examplePort.send);
    const port={...examplePort,send};
    function Screen({selection=null,owner=port}:{selection?:Point|null;owner?:Port}){
      const [selected,select]=useState("sample-04");
      return <ResultsPane port={owner} source={{kind:"legacy",snapshot,selected,select}} selection={selection}
        assessment={null} history={null} legacyReport={null}/>;
    }
    act(()=>root.render(<Screen/>));
    const select=el.querySelector<HTMLSelectElement>('[aria-label="Вид графика"]')!;
    act(()=>{select.value=String(view);select.dispatchEvent(new Event("change",{bubbles:true}));});
    const marker=()=>el.querySelector<SVGElement>('[data-series="'+series+'"] [data-index="3"]')!;
    act(()=>{marker().dispatchEvent(new MouseEvent("click",{bubbles:true}));});
    await act(async()=>el.querySelectorAll<HTMLButtonElement>(".v6-side."+to+" .v6-cells button")[j-1].click());
    const point={metric,series,positionId:"sample-04",runId:snapshot.runKey.runId,direction,repeat};
    expect(send).toHaveBeenCalledExactlyOnceWith({type:"go",key:port.key,stamp:port.stamp,payload:{
      target:{tab:"T06",fieldId:null,point:null,cell:{positionId:point.positionId,direction:to,repeat:j}},
      back:{tab:"T07",fieldId:null,cell:null,point}
    }});
    act(()=>root.render(null));
    act(()=>root.render(<Screen selection={point}/>));
    expect(document.activeElement).toBe(marker());
    act(()=>root.render(<Screen selection={{...point,runId:"old"}}/>));
    expect(el.querySelector('[role=alert]')?.textContent).toContain("прежнего запуска");
    act(()=>root.render(<Screen selection={point} owner={{...port,key:"legacy/new/open"}}/>));
    expect(el.querySelector('[role=alert]')?.textContent).toContain("прежнего запуска");
  });
