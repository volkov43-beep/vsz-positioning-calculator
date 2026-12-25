import { snapshotDigest } from "../../../../src/core/snapshot";
import { expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Opening } from "../../../../src/web/ux06/bridge/record";
import { matches, modeProof, type Intent } from "../../../../src/web/ux06/bridge/recovery";
import { acceptPlan, replaceRows } from "../../../../src/storage/modeTrial";
import { propose } from "../../../../src/planning/ux03gModes";
import { makePassport } from "../../../../src/web/ux03gModes/passport";
import { specimen } from "../../../planning/ux03gModes/specimen";
import { writeRecovery,readRecovery } from "../../../../src/storage/exchange";
import { fixture } from "../measure/fixture";
import { legacyView,checkPassport } from "../../../../src/web/ux06/shell";
import { restoreTrial } from "../../../../src/storage/trial";

const from={branch:"legacy" as const,trialId:"S-01",generation:"A",version:"v01"};
const current={...from,version:"v02"};
const old={...from,label:"Смена А",token:"T1"};
const intent:Intent={from,rename:null,token:"T1",proof:{operation:"1",digest:"D"}};
it("R02 · only a successor with its original token qualifies for proof",()=>{
  expect(matches(current,old,intent)).toBe(true);
  expect(matches(current,{...old,token:"T2"},intent)).toBe(false);
  expect(matches(current,{...old,version:"v00"},intent)).toBe(false);
  expect(matches(current,null,intent)).toBe(false);
});
it.each([from,{...current,branch:"mode" as const},{...current,generation:"B"},{...current,trialId:"other"}])(
  "R02 · refuse unrelated head %j",id=>expect(matches(id,old,intent)).toBe(false));
it("R01 · reopening the same id and version invalidates the old ticket",()=>{
  const a=new Opening("legacy"), b=new Opening("legacy");
  const stamp=a.state();
  a.close();b.inheritRetry(a,from);
  expect(a.active).toBe(false);expect(a.state()).not.toBe(stamp);
  expect(b.key).not.toBe(a.key);expect(b.active).toBe(true);expect(b.retry).toBeUndefined();
});
it("R02 · mode proof binds the exact input spelling, without storing it",async()=>{
  const passport=makePassport();
  const trial=await acceptPlan(propose({...specimen("linear-short","2016"),passportDigest:await snapshotDigest(passport)}),passport);
  const changed=(raw:string)=>replaceRows(trial,trial.rows.map((r,i)=>i?r:{...r,up:[raw,...r.up.slice(1)]}));
  const proof=await modeProof(changed("-0,00100"));
  expect(proof).not.toEqual(await modeProof(changed("-0,001")));
  expect(proof).toEqual(await modeProof(changed("-0,00100")));
  expect(JSON.stringify(proof)).not.toContain("-0,00100");
});
it("R03 · old invalid year and speed remain repairable in the full file", async()=>{
  const trial=await fixture("deviation");
  trial.machine.year="20хх";
  trial.conditions.fields.speed="−2";
  const bytes=await writeRecovery({trial,runs:[],reports:[]});
  const saved=restoreTrial((await readRecovery(bytes)).trial);
  const issues=checkPassport({view:legacyView({...saved,current:null,stale:false,snapshot:null}),pending:[]}).errors;
  expect(issues.map(x=>x.code)).toEqual(expect.arrayContaining(["F03","F04"]));
  if(process.env.UX065_QA) writeFileSync(join(process.env.UX065_QA,"old-errors.json"),bytes);
});

it("R03 · 10.5 degrees, DMS, invalid minutes and arcseconds",async()=>{
  const {quantity}=await import("../../../../src/core/ux03gModes/decimal");
  expect(quantity("10,5","deg")).toEqual(quantity("10° 30′ 00″","deg"));
  expect(()=>quantity("10° 60′ 00″","deg")).toThrow(/Минуты/);
  expect(quantity("10,5","deg")).toEqual(quantity("37800″","arcsec").div(quantity("3600","arcsec")));
});
it("R03 · inserting and ordering a target preserves both neighbours by ID",async()=>{
  const {orderByTarget}=await import("../../../../src/web/ux03gPlan/review");
  const rows=["40.000","493.000","740.500","960.000","261.250"].map((rawMm,i)=>({
    rawMm,positionId:"id"+i,origin:"manual" as const}));
  const order=orderByTarget(rows)!;
  expect(order.map(i=>rows[i].positionId)).toEqual(["id0","id4","id1","id2","id3"]);
  expect(order.map(i=>rows[i].rawMm)).toEqual(["40.000","261.250","493.000","740.500","960.000"]);
});
