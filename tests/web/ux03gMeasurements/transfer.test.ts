import { describe, expect, it } from "vitest";
import { calculateAxis } from "../../../src/core/axis";
import { preview, type Confirmation, type Mode } from "../../../src/excel/horizontal";
import { readRecovery, writeRecovery } from "../../../src/storage/exchange";
import { serializeTrialFile } from "../../../src/storage/file";
import { sourceBytes } from "../../../src/storage/measurementSource";
import { decideWrite, prepareWrite } from "../../../src/storage/repository";
import { captureTrial, readTrial, restoreTrial, type StoredTrial } from "../../../src/storage/trial";
import { applyFormCommand, applyReading, calculationBlock, revision, selectBasis, type FormContext, type Outcome } from "../../../src/web/ux03gData";
import { contextFor, inspect, selectionFor, stage, type Decision } from "../../../src/web/ux03gMeasurements/transfer";
import { number, patch, second, setup, text } from "../../excel/horizontal/helpers";
import { saved } from "../../excel/horizontal/fixture";

const confirmations: Confirmation[] = ["scope","physical-association","preserve-draft","earlier-edition"];
function applied(outcome:Outcome) {
  if (outcome.state !== "applied") throw Error(outcome.message);
  return outcome.next;
}
const stamp = (c:FormContext) => ({trialId:c.record.trialId,revision:revision(c)});
const edit = (c:FormContext,fieldId:string,raw:string) =>
  applyFormCommand(c,{...stamp(c),edit:{type:"edit",fieldId,raw}});
const capture = (c:FormContext) => captureTrial(c.request,c.record,c.planning);
const context = (trial:StoredTrial) => contextFor(trial,"generation","stored",7);
function manual(c:FormContext, mode:Mode, raw:string, repeat=1) {
  const { positionId, targetMm }=c.request.inputs.positions[0];
  return applied(applyReading(c,{ ...stamp(c),positionId,targetMm,raw,direction:"down",repeat,
    entryMode:mode,sourceUnit:mode==="achieved"?"mm":"um" }));
}
async function sample(mode:Mode) {
  const {bytes,context:{trial}}=await setup(mode);
  const choice=selectionFor(mode);
  const file=patch(bytes,s=>number(text(s,"C4","-0,0020"),"D4","0.00"));
  const c=manual(restoreTrial(trial),mode,"9,0");
  const live=context(await capture(c));
  const result=await inspect(file,live,choice);
  if (result.state!=="preview") throw Error(JSON.stringify(result.errors));
  const decision: Decision={ token:result.token,confirmations,strategy:"replace" };
  return { file,trial,choice,c,live,result,decision };
}

for (const mode of ["achieved","deviation"] as const) describe(mode,()=>{
  it("verifies both issued revision and current generation after a title-only change", async()=>{
    const {file,trial,choice}=await sample(mode);
    const current=context(await capture(applied(edit(restoreTrial(trial),"title","Новая запись"))));
    const r=await inspect(file,current,choice);
    expect(r.candidate?.guard.issuedRevision).toBe(trial.recordRevision);
    expect(r.candidate?.guard.recordRevision).toBe(current.trial.recordRevision);
    if (r.state!=="preview") throw Error();
    expect(r.required).toContain("earlier-edition");
    const decision: Decision={token:r.token,strategy:"preserve",confirmations};
    await expect(stage(file,current,choice,{...decision,confirmations:confirmations.slice(0,3)})).rejects.toThrow();
    const next=await stage(file,current,choice,decision);
    expect(next.reportMeta.title).toBe("Новая запись");
    expect(next.inputRevision).toBe(current.trial.inputRevision+1);
    expect(next.planning.receipt).toEqual(trial.planning.receipt);
  });
  it("keeps a manual value, distinguishes blank and numeric zero, and leaves cancellation pure",async()=>{
    const {file,live,choice,result,decision}=await sample(mode);
    const before=structuredClone(live);
    expect(result.changes.map(c=>[c.address,c.replaces])).toEqual([["C4",true],["D4",false]]);
    expect(result.gaps).toHaveLength(48);
    const next=await stage(file,live,choice,{...decision,strategy:"preserve"});
    expect(next.inputs.positions[0].observations.down[0].raw).toBe(mode==="achieved"?"9000":"9,0");
    expect(next.inputs.positions[0].observations.up[0].raw).toBe("0");
    expect(live).toEqual(before);
    expect(calculationBlock(restoreTrial(next))).toBeTruthy();
    expect(selectBasis(restoreTrial(next),{...stamp(restoreTrial(next)),entryMode:null}).state).toBe("new-trial");
  });
  it("preserves every gap over populated cells and does not duplicate an import", async()=>{
    const {file,live,choice}=await sample(mode);
    const changed=context(await capture(manual(restoreTrial(live.trial),mode,"-1",3)));
    const r=await inspect(file,changed,choice);
    if (r.state!=="preview") throw Error();
    const next=await stage(file,changed,choice,{token:r.token,confirmations,strategy:"replace"});
    expect(next.inputs.positions[0].observations.down[2].raw).toBe(mode==="achieved"?"-1000":"-1");
    const again=await inspect(file,context(next),choice);
    if (again.state!=="preview") throw Error();
    expect(again.changes).toHaveLength(0);
    await expect(stage(file,context(next),choice,{token:again.token,confirmations,strategy:"replace"})).rejects.toThrow();
  });
  it("retains complete source, text spelling, numeric XML, preimage, digest and recovery",async()=>{
    const {file,live,choice,decision}=await sample(mode);
    const trial=await stage(file,live,choice,decision);
    const payload={ trial,runs:[],reports:[] };
    const rec=await readRecovery(await writeRecovery(payload));
    expect(rec).toEqual(payload);
    const source=rec.trial.protocol!.imports![0];
    expect(sourceBytes(source)).toEqual(file);
    expect(source.cells[0]).toMatchObject({type:"inlineStr",lexeme:"-0,0020",address:"C4",conversionVersion:"decimal-g2-1"});
    expect(source.cells[5]).toMatchObject({type:"n",lexeme:"0.00",canonical:"0"});
    expect(source.changes[0].before.raw).toBe("9,0");
    expect(trial.inputs.positions[0].observations.down[0].raw).toBe(mode==="achieved"?"-2":"-0,0020");
    await expect(serializeTrialFile(payload)).rejects.toThrow(/v1/);
    source.chunks[0]="AAAA";
    await expect(readTrial(rec.trial)).rejects.toThrow();
  });
  it("separates a draft without the parent's receipt or history",async()=>{
    const {file,live,choice,decision}=await sample(mode);
    const next=await stage(file,live,choice,{...decision,strategy:"separate"});
    expect(next.trialId).not.toBe(live.trial.trialId);
    expect(next.planning.receipt).toBeUndefined();
    expect(next.entryStatus).toBe("draft");
    expect(await readTrial(next)).toEqual(next);
  });
  it("rejects another target, axis, positive direction, machine, mode, serial and forged passport",async()=>{
    const {file,live,choice,c,trial}=await sample(mode);
    const other=await saved(mode,["0","191","460","640","995"]);
    const changed=applied(edit(restoreTrial(trial),"model","Другой станок"));
    expect(changed.planning.receipt).toBeUndefined();
    const change=edit(c,"model","Дополнение");
    expect(change.state).toBe("confirm");
    const axis=await saved(mode,undefined,"Y");
    const sign=structuredClone(trial);
    sign.planning.frame!.positiveDirection="Назад";
    const serial=structuredClone(trial);serial.planning.serial++;
    for(const t of [other,axis,sign,await capture(changed),serial,await saved(mode==="achieved"?"deviation":"achieved")]) {
      const result=await inspect(file,{...live,trial:t},choice).catch(()=>null);
      expect(result?.candidate??null).toBeNull();
    }
    for(const address of ["B6","B8","B9","B11","B18","B26"]) {
      const tampered=patch(file,s=>text(s,address,"другое"),second);
      expect((await inspect(tampered,live,choice)).state).toBe("rejected");
    }
  });
  it("rejects later edits, file changes, draft versions and concurrent saves before installation",async()=>{
    const {file,live,choice,c,decision}=await sample(mode);
    const next=context(await capture(manual(c,mode,"2")));
    for(const now of [next,{...live,draftRevision:"8"},{...live,storageVersion:"next"},contextFor(live.trial,"other","stored",7)])
      await expect(stage(file,now,choice,decision)).rejects.toThrow();
    await expect(stage(patch(file,s=>number(s,"D4","3")),live,choice,decision)).rejects.toThrow();
    await expect(stage(file,live,choice,{...decision,confirmations:[]})).rejects.toThrow();
  });
  it("blocks a competing database head or generation even after review",async()=>{
    const {file,live,choice,decision}=await sample(mode);
    const previous={trial:live.trial,runs:[],reports:[]},trialId=live.trial.trialId;
    const candidate={...previous,trial:await stage(file,live,choice,decision)};
    const op=await prepareWrite({kind:"save",operationId:"i",generation:"generation",trialId,expectedStorageVersion:"stored",candidate});
    for(const [storageVersion,generation,state] of [["stored","generation","apply"],["other","generation","refused"],["stored","other","refused"]]) {
      expect(decideWrite(op,{generation,priorReceipt:null,target:{head:{trialId,storageVersion,deleted:false},payload:previous}}).state).toBe(state);
    }
  });
  it("requires an explicit earlier-edition path and never changes the input file",async()=>{
    const {file,live,choice}=await sample(mode);
    const before=new Uint8Array(file);
    expect((await preview(file,{...live,compareEarlier:false},choice)).state).toBe("rejected");
    expect(file).toEqual(before);
  });
});

it("checks each projected value and only computes a complete accepted plan",async()=>{
  let c:FormContext=restoreTrial(await saved("achieved",["6.711","190","460","640","995"]));
  for (const row of c.request.inputs.positions) for (const direction of ["up","down"] as const) for(let repeat=1;repeat<=5;repeat++)
    c=applied(applyReading(c,{...stamp(c),positionId:row.positionId,direction,repeat,raw:row.targetMm,
      sourceUnit:"mm",targetMm:row.targetMm,entryMode:"achieved"}));
  expect(calculationBlock(c)).toBeUndefined();
  const result=await calculateAxis({...c.request,runId:"check"});
  expect(result.state).toBe("research-computed");
  for (const [raw,expected] of [["6,7133","2.3"],["6.7087","-2.3"],["6.711","0"],["0","-6711"],["",null],["abc",null],["1e-4000",null]] as const) {
    const next=manual(c,"achieved",raw);
    const trial=await capture(next);
    expect(trial.inputs.positions[0].observations.down[0].raw).toBe(expected);
    expect(trial.protocol!.coordinates.find(r=>r.direction==="down")!.raw).toBe(raw);
    expect(!calculationBlock(next)).toBe(expected!==null);
  }
  const stale=await capture(c);
  stale.inputs.positions[0].observations.up[0].raw="1";
  await expect(readTrial(stale)).rejects.toThrow(/Проекция/);
  expect(calculationBlock(restoreTrial(stale))).toBeTruthy();
  c.planning.frame!.positiveDirection="Другая";
  expect(calculationBlock(c)).toBeTruthy();
});
it("rejects implicit conversion of a populated v1 mm deviation",async()=>{
  const {file,choice,live}=await sample("deviation");
  live.trial.inputs.positions[0].observations.down[0].sourceUnit="mm";
  const r=await inspect(file,live,choice);
  if (r.state!=="preview") throw Error();
  await expect(stage(file,live,choice,{token:r.token,confirmations,strategy:"replace"})).rejects.toThrow(/единица/);
});
