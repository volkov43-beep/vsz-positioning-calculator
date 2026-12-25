import { calculateAxis } from "../../../../src/core/axis";
import { prepareReport } from "../../../../src/reporting/snapshot";
import { draft, editorPosition } from "../../../../src/web/model";
import { newRecord } from "../../../../src/web/reportRecord";
import { freshSession } from "../../../../src/web/planModel";
import { realSnapshot } from "../../../../src/web/ux03gUncertainty/demo";
import { openBackup } from "../../../../src/storage/modeTrial";
import type { Port } from "../../../../src/web/ux06/results/contract";

export type Control = {
  targets: {x:number;display:string}[];
  observations: {up:number[];down:number[]}[];
  axis:{symbol:string;value:number}[];
  series:{id:string;points:{x:number;y:number}[]}[];
};
export async function linear(input?: Control, groups = 0, tie = false) {
  const request = draft(true);
  request.runId = "run-7";
  request.origin = {kind:"synthetic",sourceId:input?"EX-DIR":"stand-064"};
  request.inputs.axis.fullTravelMm = null;
  const targets = input?.targets ?? Array.from({length:11},(_,i)=>({x:10+72*i,display:String(10+72*i)}));
  request.inputs.positions = targets.map(({display},i)=>{
    function side(d:"up"|"down") {
      if(input) return input.observations[i][d].map(String);
      return Array.from({length:5},(_,j)=>tie?"0":(Math.sin(i/2)*2+(d==="up"?-1:1)+(j-2)*0.25).toFixed(3));
    }
    return editorPosition("sample-"+String(i+1).padStart(2,"0"),display,side("up"),side("down"));
  });
  const record = newRecord(request.trialId);
  if(groups>=3){
    record.reportMeta.title="Стенд 06.4";
    record.reportMeta.date="2026-12-18";
    record.machine.model="Синтетическая ось";
  }
  if(groups===4) record.machine.inventory="ST-064";
  const planning=freshSession(),current=await calculateAxis(request);
  if(current.state!=="research-computed") throw Error("Отказ ядра · "+JSON.stringify(current));
  const snapshot=await prepareReport(record,request,current,planning,()=>true);
  if(!snapshot) throw Error("Нет актуального снимка");
  return {request,record,current,snapshot,planning};
}
export async function approved() {
  const {host}=await realSnapshot("achieved");
  const record=structuredClone(host.record);
  record.conditions.fields.cycle="Стандартный цикл";
  const snapshot=await prepareReport(record,host.request,host.current,host.planning,()=>true);
  if(!snapshot) throw Error("Не готов расчётный снимок");
  return {...host,record,snapshot};
}
export async function restored(bytes:Uint8Array) {
  const {trial,result}=await openBackup(bytes);
  if(!result) throw Error("Отсутствует активный запуск");
  return {trial,result};
}
export const status=(label:string,reasons:string[]=[])=>({label,reasons});
export const examplePort:Port={
  branch:"legacy",key:"legacy/test-a/open-1",stamp:"s10",label:"Учебная X",busy:false,
  plan:"saved",pendingCount:0,drafts:[],blocks:{},
  statuses:{calculation:status("Актуален"),method:status("Нужно подтверждение"),uncertainty:status("Не оценена"),
    document:status("Недоступен"),conformity:status("Не установлено")},
  send:async c=>({status:"applied",stamp:c.stamp,issues:[]})
};
