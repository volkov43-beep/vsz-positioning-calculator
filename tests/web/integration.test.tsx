import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { prepareReport } from "../../src/reporting/snapshot";
import { describeFile, readRecovery, writeRecovery } from "../../src/storage/exchange";
import { captureRun } from "../../src/storage/runs";
import { captureTrial } from "../../src/storage/trial";
import { resolveEdit, type Gate } from "../../src/web/Integration";
import { draft } from "../../src/web/model";
import { freshSession } from "../../src/web/planModel";
import { newRecord } from "../../src/web/reportRecord";
import { applyFormCommand, buildFormView, canIssue, newForm, revision, selectBasis,
  type FormCommand, type FormContext, type Outcome } from "../../src/web/ux03gData";
import { CalculatorShell, Readiness } from "../../src/web/ux03gUi";

function sample(): FormContext {
  const request = draft(true);
  return { request, record: newRecord(request.trialId), planning: freshSession() };
}
function take(result: Outcome) {
  if (result.state !== "applied") throw Error(result.message);
  return result.next;
}
const stamp = (c: FormContext) => ({ trialId: c.request.trialId, revision: revision(c) });
const command = (c: FormContext, fieldId: string, raw: string): FormCommand =>
  ({ ...stamp(c), edit: { type: "edit", fieldId, raw } });
function protectedEdit(c: FormContext, key: string): Gate {
  const proposal = command(c, key, "0");
  const outcome = applyFormCommand(c, proposal);
  if (outcome.state !== "confirm") throw Error("Expected a protected value");
  return { outcome, command: proposal, field: buildFormView(c).fields.find(f => f.id === key)! };
}

it.each(Array.from({ length: 32 }, (_, i) => i))("real T04, missing groups and error state for mask %i", mask => {
  let c = newForm();
  const keys = ["title", "date", "model", "serial", "inventory"];
  for (const [i, key] of keys.entries()) {
    if (mask & (1 << i)) c = take(applyFormCommand(c, command(c, key, i === 1 ? "2024-02-29" : "0001")));
  }
  const view = buildFormView(c);
  const missing = [1, 2, 4, 24].filter(bits => !(bits & mask));
  const html = renderToStaticMarkup(<CalculatorShell view={view} active="T04" onAction={() => {}}
    attemptedTrialId={view.trialId} canReturn={false} slots={{ T05: null, T06: null, T07: null }}/>);
  expect(html).toContain("Заполнено " + (4 - missing.length) + "/4 групп");
  expect(html.includes("Заполните обязательные поля")).toBe(!!missing.length);
  for (const [i, key] of keys.entries()) {
    const input = html.match(new RegExp('<input[^>]*data-ux-target="' + key + '"[^>]*>'))?.[0];
    expect(input).toBeDefined();
    expect(input!.includes('aria-invalid="true"')).toBe(!(mask & [1,2,4,24,24][i]));
  }
  const statuses = renderToStaticMarkup(<Readiness view={view}/>);
  expect(statuses.match(/<dt>/g)).toHaveLength(4);
  expect(statuses).toContain("Нужен актуальный расчёт");
  expect(statuses).toContain("Не оценена");
});

it.each(["serial", "model", "inventory", "sign", "setup"])("confirms complete %s without changing the matrix", key => {
  const c = sample();
  const gate = protectedEdit(c, key);
  const next = take(resolveEdit(gate, "001-Б / 23", c));
  expect(buildFormView(next).fields.find(f => f.id === key)?.raw).toBe("001-Б / 23");
  expect(next.request).toBe(c.request);
  expect(applyFormCommand(next, command(next, key, "Другое")).state).toBe("new-trial");
  expect(buildFormView(c).fields.find(f => f.id === key)?.raw).toBe("");
});

it("never gives a stale dialog permission for another record or revision", () => {
  const c = sample(), gate = protectedEdit(c, "serial");
  const later = take(applyFormCommand(c, command(c, "title", "Новое имя")));
  expect(resolveEdit(gate, "001", later)).toMatchObject({ state: "rejected", code: "stale" });
  expect(resolveEdit(gate, "001", sample())).toMatchObject({ state: "rejected", code: "trial" });
  expect(later.record.machine.serial).toBeUndefined();
});

it("retains full history and controller in the validated recovery preview", async () => {
  const c = sample();
  const next = take(applyFormCommand(c, command(c, "controller", "К-001")));
  const result = await calculateAxis({ ...next.request, runId: crypto.randomUUID() });
  const trial = await captureTrial(next.request, next.record, next.planning);
  const runs = [await captureRun(result)];
  const file = await describeFile(await readRecovery(await writeRecovery({ trial, runs, reports: [] })));
  expect(file.counts.entered).toBe(50);
  expect(file.payload).toEqual({ trial, runs, reports: [] });
  expect(file.payload.trial.protocol?.fields.controller).toBe("К-001");
});

it("revalidates the report at delivery and never treats a method change as a current result", async () => {
  const c = sample();
  c.record.reportMeta = { title: "Проверка", date: "2024-02-29" };
  c.record.machine = { model: "М", inventory: "010" };
  const request = { ...c.request, runId: crypto.randomUUID() };
  const current = await calculateAxis(request);
  if (current.state !== "research-computed") throw Error(current.state);
  const snapshot = await prepareReport(c.record, request, current, c.planning, () => true);
  const ready = { ...c, request, current, snapshot };
  expect(await canIssue(ready, () => true)).toBe(true);
  let calls = 0;
  expect(await canIssue(ready, () => ++calls === 1)).toBe(false);
  const change = selectBasis(ready, { ...stamp(ready), edition: "2016" });
  if (change.state !== "confirm") throw Error(change.state);
  const next = take(change.confirm(ready));
  expect(next.stale).toBe(true);
  expect(await canIssue({ ...next, current, snapshot }, () => true)).toBe(false);
});
