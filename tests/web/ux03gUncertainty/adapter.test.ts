import {expect,it} from "vitest";
import { fromPrB } from "../../../src/web/ux03gUncertainty/adapter";
import { changeObservation,realSnapshot } from "../../../src/web/ux03gUncertainty/demo";
import { sample } from "../../../src/web/ux03gUncertainty/fixtures";
import { editBudget, evaluateUncertainty, metrics } from "../../../src/uncertainty";

it.each(["achieved","deviation"] as const)("real PR-B, %s, protects all values and signed Bbar",async mode=>{
  const {host,context:c,profile:p}=await realSnapshot(mode);
  const s=host.snapshot,before=JSON.stringify(s);
  expect(c.axisName).toBe(s.result.inputSnapshot.axis.name);
  expect(c.metrics.Bbar).toBe("-3");
  expect(s.rows[0].up[0].um).toBe(-5);
  if(mode==="achieved") expect(s.record.protocol!.coordinates[0].raw).toBe("9.995");
  const a=sample(c,"complete");
  const b=editBudget(a,a.budgetRevision,v=>v.correction={requested:true,basis:"Проверка"});
  const r=await evaluateUncertainty(c,b,p);
  expect(r.correction.status).toBe("CORRECTED");
  expect(r.metrics).toEqual((await evaluateUncertainty(c,a,p)).metrics);
  for(const k of metrics) expect(c.metrics[k]).toBe(String(s.result.axis[k]));
  expect(JSON.stringify(s)).toBe(before);
});
it("projection rejects stale snapshot, disappeared receipt, changed plan, run and record",async()=>{
  const {host:h,proof:f}=await realSnapshot("achieved");
  for(const alter of [
    {...h,stale:true},{...h,planning:{...h.planning,receipt:undefined}},
    {...h,request:{...h.request,runId:"draft"}},{...h,record:{...h.record,recordRevision:"other"}},
    {...h,record:{...h.record,basisRevision:"other"}},{...h,request:{...h.request,inputRevision:0}},
    {...h,planning:{...h.planning,serial:3}},{...h,snapshot:Object.freeze({...h.snapshot,runKey:{...h.snapshot.runKey,inputDigest:"other"}})},
    {...h,record:{...h.record,protocol:{...h.record.protocol!,edition:"2016" as const}}}
  ]) expect((await fromPrB(alter,f,()=>true)).ok).toBe(false);
  let active=true;
  const task=fromPrB(h,f,()=>active); active=false;
  expect((await task).ok).toBe(false);
  expect((await fromPrB(h,{...f,cycleRecord:""},()=>true)).ok).toBe(false);
});
it.each(["deviation","achieved"] as const)("live %s edit invalidates old U and preserves trial",async mode=>{
  const source=await realSnapshot(mode);
  const original=source.context,b=sample(original,"complete");
  const next=await changeObservation(source);
  expect(next.context.trialId).toBe(original.trialId);
  expect(next.context.runId).not.toBe(original.runId);
  expect(next.context.inputRevision).toBeGreaterThan(original.inputRevision);
  expect(next.context.inputDigest).not.toBe(original.inputDigest);
  expect(next.context.metrics).not.toEqual(original.metrics);
  expect(next.host.snapshot.rows[0].up[0].um).toBe(-4);
  expect(source.host.snapshot.rows[0].up[0].um).toBe(-5);
  expect((await evaluateUncertainty(next.context,b,source.profile)).metrics.B.status).toBe("STALE");
});
