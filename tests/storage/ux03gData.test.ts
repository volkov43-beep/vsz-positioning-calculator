import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { prepareReport } from "../../src/reporting/snapshot";
import { applyFormCommand, applyReading, buildFormView, newForm, protocolOf, revision, selectBasis,
  type FormContext, type Outcome } from "../../src/web/ux03gData";
import { readExchangeFile, readRecovery, writeRecovery } from "../../src/storage/exchange";
import { deserializeTrialFile, openTrialFile, serializeTrialFile, v1Limitations, validatePayload, type StoredPayload } from "../../src/storage/file";
import { encodeJsonBytes, fileContentDigest, parseJsonBytes } from "../../src/storage/json";
import { freezeReport, restoreReport } from "../../src/storage/reports";
import { decideWrite, prepareWrite, separateCopy } from "../../src/storage/repository";
import { captureRun } from "../../src/storage/runs";
import { captureTrial, readTrial, restoreTrial } from "../../src/storage/trial";

const example = (name = "03-t06-history") => readFile("docs/meeting-04/acceptance-examples/"+name+".vsz-trial.json");
const stamp = (c: FormContext) => ({ trialId:c.request.trialId,revision:revision(c) });
function accepted(out: Outcome) {
  if (out.state !== "applied") throw Error(out.message);
  return out.next;
}
function change(c: FormContext, fieldId: string, raw: string) {
  return accepted(applyFormCommand(c,{ ...stamp(c),edit:{ type:"edit",fieldId,raw } }));
}
const payload = async (c: FormContext): Promise<StoredPayload> =>
  ({ trial:await captureTrial(c.request,c.record,c.planning),runs:[],reports:[] });
async function transition(before: StoredPayload, after: StoredPayload, liveVersion = "a") {
  const trialId = before.trial.trialId, generation = "g";
  const op = await prepareWrite({ trialId,generation,operationId:"operation",kind:"save",expectedStorageVersion:"a",candidate:after });
  return decideWrite(op,{ generation,priorReceipt:null,
    target:{ head:{ trialId,storageVersion:liveVersion,deleted:false },payload:before } });
}

it.each(["01-draft","02-t06","03-t06-history","04-planned"])("opens legacy %s without upgrading or activating history", async name => {
  const bytes = await example(name);
  const original = (await readExchangeFile(bytes)).payload;
  const c = await openTrialFile(bytes);
  expect(buildFormView(c).entryMode).toBe("deviation");
  expect(c.currentReport).toBeNull();
  expect(c.currentResult).toBeNull();
  expect(c.record).not.toHaveProperty("protocol");
  expect(await captureTrial(c.request,c.record,c.planning,c.entryStatus)).toEqual(original.trial);
  expect(Buffer.from(await serializeTrialFile(original))).toEqual(bytes);
});
it("keeps compatible new data in v1 after choosing the standard basis", async () => {
  const c = newForm();
  const m = accepted(selectBasis(c,{ ...stamp(c),entryMode:"deviation" }));
  const d = accepted(selectBasis(m,{ ...stamp(m),edition:"2006" }));
  expect((await transition(await payload(m),await payload(d))).state).toBe("apply");
  const p = await payload(d);
  expect(v1Limitations(p)).toEqual([]);
  expect(await deserializeTrialFile(await serializeTrialFile(p))).toEqual(p);
});
it("protects old history and new report snapshots, fails closed for v1, restores a full isolated backup", async () => {
  const old = await deserializeTrialFile(await example());
  const c = change(restoreTrial(old.trial),"controller","Контролёр");
  const request = { ...c.request,runId:"fresh" };
  const result = await calculateAxis(request);
  const snap = await prepareReport(c.record,request,result,c.planning,() => true);
  if (!snap) throw Error("snapshot");
  const added = freezeReport(snap);
  const restored = await restoreReport(added,result);
  expect(restored.record.protocol?.fields.controller).toBe("Контролёр");
  const edited = { ...old,trial:await captureTrial(request,c.record,c.planning) };
  expect(await transition(old,edited)).toEqual({ state:"apply" });
  expect(await transition(old,edited,"b")).toMatchObject({ code:"SAVE_CONFLICT" });
  const all = { ...edited,runs:[...old.runs,await captureRun(result)],reports:[...old.reports,added] };
  expect((await validatePayload(all)).reports.slice(0,-1)).toEqual(old.reports);
  expect(v1Limitations(all)).toEqual(expect.arrayContaining(["controller","дополнения в снимках истории"]));
  await expect(serializeTrialFile(all)).rejects.toMatchObject({ code:"FILE_VERSION" });
  const fake = { format:"vsz-trial",formatVersion:"1.0",payload:all };
  const sealed = encodeJsonBytes({ ...fake,integrity:{algorithm:"SHA-256",digest:await fileContentDigest(fake)} });
  await expect(deserializeTrialFile(sealed)).rejects.toMatchObject({ code:"FILE_VERSION" });
  const backup = await writeRecovery(all);
  expect(await readRecovery(backup)).toEqual(all);
  await expect(deserializeTrialFile(backup)).rejects.toMatchObject({ code:"FILE_VERSION" });
  const bad = parseJsonBytes(backup) as {payload:StoredPayload};
  bad.payload.trial.reportMeta.title = "Подмена";
  await expect(readRecovery(encodeJsonBytes(bad))).rejects.toMatchObject({ code:"FILE_INTEGRITY" });
  const changed = structuredClone(all);
  changed.reports.at(-1)!.reportSnapshot.assessment.total++;
  await expect(validatePayload(changed)).rejects.toThrow("Оценка");
  const copy = separateCopy(all,{ trialId:"copy",recordRevision:"copy-record",createdAt:old.trial.createdAt });
  expect(copy.trial.protocol).toEqual(all.trial.protocol);
  expect(copy.runs).toEqual([]);
  expect(old.runs).toHaveLength(2);
  expect(old.reports).toHaveLength(3);
  expect(await deserializeTrialFile(await example())).toEqual(old);
});
it("rejects unknown versions, fields and duplicate IDs without repairing the original", async () => {
  const t = (await payload(newForm())).trial;
  const p = protocolOf(t);
  await expect(readTrial({ ...t,protocol:{...p,version:2} })).rejects.toMatchObject({ code:"FILE_VERSION" });
  await expect(readTrial({ ...t,protocol:{...p,fields:{ serial:"A" }} })).rejects.toThrow();
  const item = { id:"a",values:{ label:"Стенд",value:"0",unit:"мм" } };
  await expect(readTrial({ ...t,protocol:{...p,rows:{ "custom-regime":[item,item] }} })).rejects.toThrow("Повтор ID");
  expect(await readTrial(t)).toEqual(t);
});
it("does not reinterpret or rescale a decimal deviation after repeated saves", async () => {
  const c = restoreTrial((await deserializeTrialFile(await example("02-t06"))).trial);
  const pos = c.request.inputs.positions[0];
  const o = pos.observations.up[0];
  o.raw = "−0,00230";
  o.sourceUnit = "mm";
  const before = await payload(c);
  for (let i=0; i<2; i++) {
    const reopened = restoreTrial((await deserializeTrialFile(await serializeTrialFile(before))).trial);
    const request = { ...reopened.request,runId:"test-"+i };
    const r = await calculateAxis(request);
    const report = await prepareReport(c.record,request,r,c.planning,() => true);
    expect(report?.rows[0].up[0]).toMatchObject({ raw:"−0,00230",sourceUnit:"mm",um:-2.3 });
    expect(await payload(reopened)).toEqual(before);
  }
  expect(applyReading(c,{ ...stamp(c),entryMode:"deviation",positionId:pos.positionId,targetMm:pos.targetMm,
    repeat:1,direction:"up",raw:o.raw,sourceUnit:"um" }).state).toBe("new-trial");
  const after = structuredClone(before);
  after.trial.inputRevision++;
  after.trial.recordRevision = "rebound";
  after.trial.inputs.positions[0].observations.up[0].sourceUnit = "um";
  expect(await transition(before,after)).toMatchObject({ code:"INVALID_TRANSITION" });
});
it("blocks overwrites of a measured correction, axis, frame or target at commit", async () => {
  const before = await deserializeTrialFile(await example());
  before.trial.conditions.fields.corrections = "yes";
  before.trial.recordRevision = "prior-edit";
  for (const kind of ["correction","axis","frame","target"]) {
    const after = structuredClone(before);
    after.trial.recordRevision = "changed";
    after.trial.inputRevision++;
    if (kind === "correction") after.trial.conditions.fields.corrections = "no";
    if (kind === "axis") after.trial.inputs.axis.name = "Y";
    if (kind === "frame") after.trial.planning.frame = {system:"Ноль",positiveDirection:"влево"};
    if (kind === "target") after.trial.inputs.positions[0].targetMm = "50";
    expect(await transition(before,after)).toMatchObject({ code:"INVALID_TRANSITION" });
  }
});
it("retires the plan receipt for changed conditions without replacing the plan or inputs", async () => {
  const old = await deserializeTrialFile(await example("04-planned"));
  const c = change(restoreTrial(old.trial),"warmup","Два цикла");
  const next = (await payload(c)).trial;
  expect(next.planning.receipt).toBeUndefined();
  expect(next.planning.accepted).toEqual(old.trial.planning.accepted);
  expect(next.basisRevision).not.toBe(next.planBasisRevision);
  expect(next.planning.serial).toBe(old.trial.planning.serial+1);
  expect(next.inputs).toEqual(old.trial.inputs);
});
