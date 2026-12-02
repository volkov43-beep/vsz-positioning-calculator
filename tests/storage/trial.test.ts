import { expect, it } from "vitest";
import { calculateAxis } from "../../src/core/axis";
import { snapshotDigest } from "../../src/core/snapshot";
import { prepareApply, propose } from "../../src/planning";
import { captureTrial, readInputs, readRecord, readTrial, restoreTrial } from "../../src/storage/trial";
import { draft } from "../../src/web/model";
import { activeTrial, freshSession, planRequest, teachingForm } from "../../src/web/planModel";
import { newRecord, revise } from "../../src/web/reportRecord";

it("keeps arbitrary draft strings at exactly their addresses, units and source order", async () => {
  const request = draft(false);
  const record = newRecord(request.trialId);
  const values = [
    "0",
    "-0",
    "−0,00100",
    "0,",
    "1e-",
    "abc",
    " ",
    "",
    null,
    "1e-12",
    "12.5".padEnd(4096, "0"),
    "2.3000",
  ];
  const obs = request.inputs.positions.flatMap((p) => [...p.observations.up, ...p.observations.down]);
  values.forEach((value, i) => {
    obs[i].raw = value;
    obs[i].sourceUnit = i % 2 ? "um" : "mm";
  });
  const [first, second] = request.inputs.positions;
  first.observations.up = [...first.observations.up].reverse();
  first.targetMm = second.targetMm = "22.000"; // Duplicate physical targets are a domain check.
  request.inputs.axis.name = "";
  record.conditions.fields.instrumentId = "SYN-1";
  record.conditions.temperatures = [{ id: "t-1", location: "стенд", start: " ", end: "1e-" }];
  record.reportMeta.date = "ещё не указано";
  const saved = await captureTrial(request, record, freshSession());
  const restored = restoreTrial(await readTrial(JSON.parse(JSON.stringify(saved))));
  expect(restored.request).toEqual(request);
  expect(restored.record).toEqual(record);
  expect(await snapshotDigest(restored.request.inputs)).toBe(await snapshotDigest(request.inputs));
  obs[0].raw = "20";
  expect(restored.request.inputs.positions[0].observations.up.find((o) => o.repeat === 1)).toMatchObject({
    raw: "0",
    sourceUnit: "mm",
  });
});

it("preserves an empty trial, sparse metadata and partially edited planning settings", async () => {
  const request = draft(false);
  request.inputs.positions = [];
  request.inputs.axis.fullTravelMm = null;
  const record = newRecord(request.trialId);
  const planning = freshSession();
  planning.form = { ...teachingForm(), left: "1e-", count: "-", gridStep: "0,", confirmed: false };
  planning.manualForm = { ...freshSession().form, positive: "вправо", start: "  " };
  planning.serial = 12;
  const snapshot = await captureTrial(request, record, planning, "submitted");
  expect(snapshot.planning.accepted).toBeUndefined();
  expect(restoreTrial(snapshot)).toEqual({ request, record, planning, entryStatus: "submitted" });
});

it.each(["id", "repeat", "range", "short", "unit", "raw-type", "direction", "foreign-profile"] as const)(
  "rejects ambiguous addresses and unsupported structures (%s)",
  (field) => {
    const inputs = draft(false).inputs;
    const [a, b] = inputs.positions;
    const [first, next] = a.observations.up;
    switch (field) {
      case "id":
        a.positionId = b.positionId;
        break;
      case "repeat":
        first.repeat = next.repeat;
        break;
      case "range":
        first.repeat = 6;
        break;
      case "short":
        a.observations.down = a.observations.down.slice(1);
        break;
      case "unit":
        Object.assign(first, { sourceUnit: "cm" });
        break;
      case "raw-type":
        Object.assign(first, { raw: 2 });
        break;
      case "direction":
        Object.assign(a.observations, { both: [] });
        break;
      case "foreign-profile":
        inputs.profile = { ...inputs.profile };
        Object.assign(inputs.profile, { sdMethod: "approved" });
        break;
    }
    expect(() => readInputs(inputs)).toThrow();
  },
);

it("rejects metadata in the wrong group, duplicate temperature IDs and a noncalendar instant", () => {
  const rec = newRecord("synthetic");
  expect(() => readRecord({ ...rec, reportMeta: { instrumentId: "synthetic" } })).toThrow();
  const t = { id: "T1", start: "", end: "", location: "" };
  expect(() => readRecord({ ...rec, conditions: { fields: {}, temperatures: [t, t] } })).toThrow();
  expect(() => readRecord({ ...rec, createdAt: "2025-02-31T00:00:00Z" })).toThrow();
});

async function applied() {
  const request = draft(false);
  const form = teachingForm(),
    planning = { ...freshSession(), form };
  const current = activeTrial(request, planning);
  const accepted = await propose(await planRequest(current, form));
  const op = await prepareApply(current, accepted, accepted.version);
  if (op.state !== "ready") throw Error(op.state);
  return {
    request: { ...request, inputRevision: op.receipt.inputRevision, inputs: op.inputs },
    record: revise(newRecord(request.trialId), "plan"),
    planning: { ...planning, accepted, receipt: op.receipt, frame: accepted.request.passport.frame },
  };
}
it("round trips the accepted plan, its receipt, separately edited working form and independent revisions", async () => {
  const { request, record, planning } = await applied();
  planning.form = { ...planning.form, end: "850,00" };
  planning.serial++;
  const trial = await captureTrial(request, record, planning);
  expect(restoreTrial(await readTrial(trial))).toEqual({ request, record, planning, entryStatus: "draft" });
  expect(trial.planning.accepted!.request.section.endMm).toBe("960");
  expect(trial.planning.form.end).toBe("850,00");
  const newer = revise(record, "engineering");
  const retained = await captureTrial(request, newer, {
    ...planning,
    serial: planning.serial + 1,
    receipt: undefined,
  });
  expect(retained.planning.accepted).toEqual(planning.accepted);
  expect(retained.planBasisRevision).not.toBe(retained.basisRevision);
  expect(Object.hasOwn(retained.planning, "receipt")).toBe(false);
});

it("rejects forged accepted geometry, substituted targets, receipts and foreign bases", async () => {
  const { request, record, planning } = await applied();
  const trial = await captureTrial(request, record, planning);
  const broken = structuredClone(trial);
  broken.planning.accepted!.intervalsMm[0] = "0";
  await expect(readTrial(broken)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  const target = structuredClone(trial);
  target.inputs.positions[0].targetMm = "40.000001";
  await expect(readTrial(target)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  const wrongReceipt = structuredClone(trial);
  wrongReceipt.planning.receipt!.inputDigest = "0".repeat(64);
  await expect(readTrial(wrongReceipt)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  await expect(readTrial({ ...trial, trialId: "another" })).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
  const without = structuredClone(trial);
  delete without.planning.accepted;
  await expect(readTrial(without)).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
});

it("captures before asynchronous validation and restores T06 without resurrecting the run ID", async () => {
  const request = draft(true),
    expected = structuredClone(request);
  const pending = captureTrial(
    { ...request, runId: "old-computation" },
    newRecord(request.trialId),
    freshSession(),
  );
  request.inputs.positions[2].observations.up[4].raw = "0";
  const restored = restoreTrial(await pending);
  expect(restored.request).toEqual(expected);
  const result = await calculateAxis({ ...restored.request, runId: "fresh-attempt" });
  expect(result).toMatchObject({ state: "research-computed", axis: { B: 4, Bbar: 0.8, M: 2 } });
});
