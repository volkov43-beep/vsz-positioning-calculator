import { expect, it, vi } from "vitest";
import { propose, sourceRow } from "../../../src/planning";
import { draft } from "../../../src/web/model";
import { activeTrial, freshSession, planRequest, teachingForm } from "../../../src/web/planModel";
import { PlanEdits } from "../../../src/web/ux03gPlan/edits";

async function proposal() {
  const req = draft(false), session = { ...freshSession(), form:teachingForm() };
  const plan = await propose(await planRequest(activeTrial(req,session),session.form));
  const rows = plan.positions.map(sourceRow);
  expect(rows).toHaveLength(5);
  return { req, session, edits:new PlanEdits(req.trialId),
    preview:{ plan, inputs:req.inputs, rows, initial:rows, dirty:false, changed:false, series:1 } };
}

it.each(["checking","applying"] as const)("fails closed after interrupted %s", async phase => {
  const { req,session,edits,preview } = await proposal();
  edits.mark(phase,req,session,phase === "applying" ? preview : undefined);
  expect(edits.reason(req,session)).toContain("Дождитесь");
  edits.interrupt();
  expect(edits.reason(req,session)).toContain("прервана");
  edits.dismiss();
  expect(edits.reason(req,session)).toBe("");
});

it.each(["editing","reviewed"] as const)("keeps the %s proposal on unmount until explicit cancellation", async phase => {
  const { req,session,edits,preview } = await proposal();
  edits.mark(phase,req,session,preview);
  const seen = edits.version();
  edits.interrupt();
  expect(edits.proposal?.preview).toBe(preview);
  expect(edits.reason(req,session)).toContain(phase === "editing" ? "непроверенные" : "не применено");
  edits.dismiss();
  expect(edits.version()).toBeGreaterThan(seen);
  expect(edits.reason(req,session)).toBe("");
});

it.each(["trial","input revision","inputs","conditions"] as const)("refuses a stale proposal on changed %s", async kind => {
  const { req,session,edits,preview } = await proposal();
  edits.mark("reviewed",req,session,preview);
  const fresh = {...req};
  if (kind === "trial") fresh.trialId = "different";
  if (kind === "input revision") fresh.inputRevision++;
  if (kind === "inputs") fresh.inputs = structuredClone(req.inputs);
  if (kind === "conditions") session.serial++;
  expect(edits.reason(fresh,session)).toMatch(/изменилось|устарело/);
});

it("proposal dismissal cannot finish a coordinate, or vice versa",async () => {
  const { req,session,edits,preview } = await proposal();
  edits.coordinate("a","0");
  edits.mark("reviewed",req,session,preview);
  edits.dismiss();
  expect(edits.reason(req,session)).toContain("координаты a");
  edits.mark("editing",req,session,preview);
  edits.coordinate("a",null);
  expect(edits.reason(req,session)).toContain("правку плана");
});

it("invalidates in-flight jobs even after a complete edit / undo cycle",() => {
  const req=draft(false), edits=new PlanEdits(req.trialId), session=freshSession();
  const changed=vi.fn(), unsubscribe=edits.subscribe(changed);
  const stamp=edits.version();
  edits.coordinate("row","11,");
  edits.coordinate("row",null);
  expect(edits.reason(req,session)).toBe("");
  expect(edits.version()).not.toBe(stamp);
  expect(changed).toHaveBeenCalledTimes(2);
  unsubscribe();
  edits.mark("checking",req,session);
  edits.dismiss();
  expect(changed).toHaveBeenCalledTimes(2);
  expect(edits.version()).toBeGreaterThan(stamp+2);
});

it("does not share buffers on reopen or switch, including a reused position ID",() => {
  const old=new PlanEdits("one");
  old.coordinate("p01","");
  for (const id of ["one","two"]) {
    const current=new PlanEdits(id);
    expect(current.raw("p01")).toBeUndefined();
    current.coordinate("p01","0");
    expect(current.raw("p01")).toBe("0");
    expect(old.raw("p01")).toBe("");
  }
});
