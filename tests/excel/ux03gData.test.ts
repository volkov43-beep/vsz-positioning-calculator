import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { readWorkbook } from "../../src/excel/ooxml/read";
import { writeWorkbook } from "../../src/excel/ooxml/write";
import { acceptedPlanTemplate, exportWorkbook, prepareCandidate, previewWorkbook } from "../../src/excel/workbook";
import { readExchangeFile } from "../../src/storage/exchange";
import { deserializeTrialFile, serializeTrialFile } from "../../src/storage/file";
import { captureTrial, restoreTrial } from "../../src/storage/trial";
import { applyFormCommand, buildFormView, protocolOf, revision, v1Limitations } from "../../src/web/ux03gData";

async function source(name = "03-t06-history") {
  return (await readExchangeFile(await readFile("docs/meeting-04/acceptance-examples/"+name+".vsz-trial.json"))).payload;
}
it("physically round-trips mixed raw text and repeat order in JSON and XLSX v1 with intact history", async () => {
  const original = await source();
  const p = structuredClone(original);
  p.trial.inputRevision++;
  p.trial.recordRevision = "different-sources";
  const first = p.trial.inputs.positions[0];
  const values = [null,""," ","+0,000","-1.20","«»","\\abc","−0,00230","0","1,00"];
  first.observations.up = [...first.observations.up].reverse();
  for (const [i,o] of [...first.observations.up,...first.observations.down].entries()) {
    o.raw = values[i];
    if (i === 7) o.sourceUnit = "mm";
  }
  const json = await deserializeTrialFile(await serializeTrialFile(p));
  expect(json).toEqual(p);
  const model = await exportWorkbook(json,"history");
  const blob = await writeWorkbook(model);
  const book = await readWorkbook(new Uint8Array(await blob.arrayBuffer()));
  const preview = await previewWorkbook(book);
  if (preview.state !== "unchanged") throw Error(preview.state);
  const restored = await prepareCandidate(book,{ action:"restore",token:preview.token });
  expect(restored).toEqual(p);
  expect(restored.reports).toEqual(original.reports);
  expect(buildFormView(restoreTrial(restored.trial)).entryMode).toBe("deviation");
});
it("isolates a changed target until explicit approval and creates a new trial without history", async () => {
  const old = await source();
  const book = await exportWorkbook(old,"history");
  book.visible.rows[0].target = "1.123";
  const preview = await previewWorkbook(book);
  if (preview.state !== "changed") throw Error(preview.state);
  expect(preview.addresses).toContain("Измерения!C8");
  const action = { action:"new-draft" as const,token:preview.token };
  await expect(prepareCandidate(book,action)).rejects.toThrow("принадлежность");
  expect(old).toEqual(await source());
  const next = await prepareCandidate(book,{ ...action,observationsBelongHere:true });
  expect(next.trial.trialId).not.toBe(old.trial.trialId);
  expect(next.runs).toEqual([]);
  expect(next.reports).toEqual([]);
});
it("refuses both v1 scopes with a field list, leaving source data intact", async () => {
  const old = await source();
  const c = restoreTrial(old.trial);
  const res = applyFormCommand(c,{ trialId:c.request.trialId,revision:revision(c),
    edit:{ type:"edit",fieldId:"controller",raw:"Синтетическая запись" } });
  if (res.state !== "applied") throw Error(res.state);
  const t = res.next;
  const payload = { ...old,trial:await captureTrial(t.request,t.record,t.planning) };
  const before = structuredClone(payload);
  expect(v1Limitations(payload)).toContain("controller");
  for (const scope of ["sources","history"] as const)
    await expect(exportWorkbook(payload,scope)).rejects.toThrow("controller");
  expect(payload).toEqual(before);
  expect(old).toEqual(await source());
});
it("does not present a v1 deviation template as a coordinate template", async () => {
  const { trial } = await source("04-planned");
  expect((await acceptedPlanTemplate(trial)).kind).toBe("template");
  trial.protocol = { ...protocolOf(trial),entryMode:"achieved" };
  await expect(acceptedPlanTemplate(trial)).rejects.toThrow("отклонений");
});
it("rejects a physical numeric 2.3 at D8 without changing the original template", async () => {
  const bytes = await readFile("docs/excel-01a/templates/VSZ_Шаблон_испытания.xlsx");
  const parts = unzipSync(bytes);
  const sheet = "xl/worksheets/sheet3.xml";
  parts[sheet] = strToU8(strFromU8(parts[sheet]).replace('<x:c r="D8" s="29"/>',
    '<x:c r="D8" s="29"><x:v>2.3</x:v></x:c>'));
  await expect(readWorkbook(Uint8Array.from(zipSync(parts)))).rejects.toThrow(/Измерения!D8.*текст/);
  expect((await readWorkbook(bytes)).kind).toBe("template");
});
